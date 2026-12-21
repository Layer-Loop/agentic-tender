/**
 * A merchant's order desk: the internal screen its pricing and order team works in,
 * shown in the demonstration as a page open to judges. Its API is for that page only:
 * same origin (no CORS), JSON bodies (so another site's form cannot post to it).
 *
 *   GET  /desk/api/overview                    the merchant, its agent's addresses, settings, tenders (internal view), orders, traffic
 *   POST /desk/api/settings                    {priceNextYourself}
 *   POST /desk/api/tenders/{reference}/decision {floor, bid} or {decline}: a tender waiting for the pricing team
 *
 * Access: "open" for the demonstration, where the page says it is a company's internal system
 * shown openly; or the hash of a desk key, sent as Authorization: Bearer, as a real one would need.
 */
import { hashKey, type MerchantDesk } from "./desk.ts";

export interface DeskServerOptions {
  /** This site's origin: its agent's public addresses. */
  origin: string;
  access: "open" | { keyHash: string };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export function deskServer(desk: MerchantDesk, options: DeskServerOptions) {
  const allowed = (request: Request) => {
    if (options.access === "open") return true;
    const auth = request.headers.get("authorization");
    return auth?.startsWith("Bearer ") === true && hashKey(auth.slice(7).trim()) === options.access.keyHash;
  };

  return async function fetch(request: Request): Promise<Response | undefined> {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/desk/api/")) return undefined;
    if (!allowed(request)) return json({ error: "the order desk needs signing in" }, 401);
    // Only this site's own page: a request another site's page makes carries its own origin.
    const origin = request.headers.get("origin");
    if (origin && origin !== options.origin) return json({ error: `the order desk is for ${desk.merchant.name}'s own page` }, 403);
    if (request.method === "POST" && !request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "send JSON" }, 415);

    if (path === "/desk/api/overview" && request.method === "GET") {
      const tenders = await desk.internalTenders(20);
      return json({
        merchant: { id: desk.merchant.id, name: desk.merchant.name },
        agent: { card: `${options.origin}/.well-known/agent-card.json`, a2a: `${options.origin}/a2a`, mcp: `${options.origin}/mcp` },
        settings: await desk.settings(),
        tenders,
        orders: tenders.flatMap((t) => ("order" in t && t.order ? [{ reference: t.reference, ...t.order }] : [])),
        traffic: await desk.traffic(60),
      });
    }
    if (path === "/desk/api/settings" && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as { priceNextYourself?: unknown };
      if (typeof body.priceNextYourself !== "boolean") return json({ error: "priceNextYourself is true or false" }, 400);
      return json({ settings: await desk.setPriceNextYourself(body.priceNextYourself) });
    }
    const decision = /^\/desk\/api\/tenders\/(tnd_[0-9a-f]{16})\/decision$/.exec(path);
    if (decision && request.method === "POST") {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const r = await desk.decide(decision[1]!, body);
      return r.ok ? json({ ok: true }) : json({ error: r.reason }, r.status);
    }
    return json({ error: "not found" }, 404);
  };
}
