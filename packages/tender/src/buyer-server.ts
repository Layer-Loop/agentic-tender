/**
 * Elmbrook procurement's API: for its own page only (same origin, no CORS; JSON bodies, so
 * another site's form cannot post to it). The page's people and its assistant use the same
 * routes, except the ceiling: only the page's own form sets or approves it, so the model
 * never chooses one (the assistant's site actions have no ceiling action).
 *
 *   GET  /procurement/api/overview          everything the page shows
 *   GET  /procurement/api/assistant         what the assistant reads: no ceiling amount
 *   GET  /procurement/api/capacity          ask each approved supplier's agent, over A2A (a read: it changes nothing anywhere but this page's copy of the answers)
 *   POST /procurement/api/ceiling           {amount}: set by the head of procurement
 *   POST /procurement/api/ceiling/decision  {approve, reason?}: the commercial director
 *   POST /procurement/api/tenders           {biddingSeconds?, by?}: start the tender
 *   POST /procurement/api/reset             clear the capacity answers, the ceiling, past tenders and the traffic
 *
 * Access: "open" for the demonstration (the page says it is an internal system shown
 * openly), or the hash of a key sent as Authorization: Bearer.
 */
import { hashKey } from "./desk.ts";
import type { BuyerDesk } from "./buyer.ts";

export interface BuyerServerOptions {
  origin: string;
  access: "open" | { keyHash: string };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });

export function buyerServer(desk: BuyerDesk, options: BuyerServerOptions) {
  const allowed = (request: Request) => {
    if (options.access === "open") return true;
    const auth = request.headers.get("authorization");
    return auth?.startsWith("Bearer ") === true && hashKey(auth.slice(7).trim()) === options.access.keyHash;
  };

  return async function fetch(request: Request): Promise<Response | undefined> {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/procurement/api/")) return undefined;
    if (!allowed(request)) return json({ error: "Elmbrook procurement needs signing in" }, 401);
    const origin = request.headers.get("origin");
    if (origin && origin !== options.origin) return json({ error: `this is ${desk.buyer.name}'s own system` }, 403);
    if (request.method === "POST" && !request.headers.get("content-type")?.startsWith("application/json")) return json({ error: "send JSON" }, 415);
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};

    if (path === "/procurement/api/overview" && request.method === "GET") return json(desk.overview());
    if (path === "/procurement/api/assistant" && request.method === "GET") return json(desk.assistantView());
    if (path === "/procurement/api/capacity" && request.method === "GET") {
      await desk.checkCapacity();
      return json(desk.assistantView().suppliers);
    }
    if (path === "/procurement/api/ceiling" && request.method === "POST") {
      const r = desk.setCeiling(body.amount);
      return r.ok ? json(r.ceiling) : json({ error: r.reason }, 400);
    }
    if (path === "/procurement/api/ceiling/decision" && request.method === "POST") {
      const r = desk.decideCeiling(body);
      return r.ok ? json(r.ceiling) : json({ error: r.reason }, 409);
    }
    if (path === "/procurement/api/tenders" && request.method === "POST") {
      const by = typeof body.by === "string" && body.by.trim() ? body.by.trim().slice(0, 80) : desk.buyer.head.name;
      const seconds = body.biddingSeconds === undefined ? 60 : Number(body.biddingSeconds);
      const r = desk.startTender(by, seconds);
      return r.ok ? json({ id: r.tender.id, state: r.tender.state, invited: r.tender.invited.map((i) => i.name), biddingSeconds: r.tender.biddingSeconds }, 202) : json({ error: r.reason }, 409);
    }
    if (path === "/procurement/api/reset" && request.method === "POST") {
      const r = desk.reset();
      return r.ok ? json({ ok: true }) : json({ error: r.reason }, 409);
    }
    return json({ error: "not found" }, 404);
  };
}
