/**
 * The hosted entry: all four companies from one Worker, each on its own address under
 * demo.mattering.ai, each run in its own Durable Object.
 *
 *   elmbrook.demo.mattering.ai   Elmbrook procurement, with its assistant
 *   halden.demo.mattering.ai     Halden's order desk, and its agent
 *   brannock.demo.mattering.ai   Brannock & Vale's agent only
 *   sorrel.demo.mattering.ai     Sorrel's agent only
 *
 * The Worker picks the site from the host name, serves the internal systems' pages from
 * static assets, and passes everything else to the site's Durable Object, which keeps the
 * site's data and runs its tenders. Locally, `npm run dev:worker` serves the same at
 * http://<site>.localhost:8787.
 *
 * Elmbrook's server reaches each merchant's agent with an ordinary HTTP request, handed to
 * that merchant's Durable Object (a Worker cannot always fetch its own custom domains): the
 * same request, the same key and the same server code as over the internet.
 */
import { DurableObject } from "cloudflare:workers";
import { durableStore, type DeskStore } from "../packages/tender/src/desk.ts";
import type { BuyerSnapshot } from "../packages/tender/src/buyer.ts";
import { elmbrookApp } from "../sites/elmbrook/app.ts";
import { haldenApp } from "../sites/halden/app.ts";
import { brannockApp } from "../sites/brannock/app.ts";
import { sorrelApp } from "../sites/sorrel/app.ts";

export interface Env {
  SITE: DurableObjectNamespace<Site>;
  ASSETS: Fetcher;
  /** Mattering's MCP server. Default https://mattering.ai/mcp. */
  MCP_URL?: string;
  /** Secrets. Elmbrook's assistant's model key. */
  ANTHROPIC_API_KEY?: string;
  /** The keys each merchant issued to Elmbrook: "halden=…,brannock=…,sorrel=…". */
  ELMBROOK_SUPPLIER_KEYS?: string;
  /** Each merchant's record of the key it issued to Elmbrook: "elmbrook-homes=sha256:…". */
  HALDEN_CUSTOMER_KEYS?: string;
  BRANNOCK_CUSTOMER_KEYS?: string;
  SORREL_CUSTOMER_KEYS?: string;
}

const SITES = ["elmbrook", "halden", "brannock", "sorrel"] as const;
type SiteId = (typeof SITES)[number];
/** The sites whose people's screens are shown, from static assets. */
const PAGES: Partial<Record<SiteId, RegExp>> = {
  // Everything but the server's own paths.
  elmbrook: /^\/(?!procurement\/api\/|llm\/)/,
  halden: /^\/(?!desk\/api\/|api\/|a2a$|mcp$|\.well-known\/agent-card\.json$)/,
};
/** The assistant's public files, which other sites read: CORS for anyone. */
const AGENT_FILES = /^\/(agent-manifest\.json|[a-z_]+\.network\.json|links\.json|agent-mcp\.json)$/;

/** Where the sites live: from the request, so the same code runs hosted and on this computer. */
function placeOf(url: URL): { site: SiteId; origins: Record<SiteId, string> } | undefined {
  const [first, ...rest] = url.host.split(".");
  if (!SITES.includes(first as SiteId)) return undefined;
  const base = rest.join(".");
  return { site: first as SiteId, origins: Object.fromEntries(SITES.map((s) => [s, `${url.protocol}//${s}.${base}`])) as Record<SiteId, string> };
}

/** The page's security policy. The other sites are named so it also works off https on this computer. */
const csp = (origins: Record<SiteId, string>) =>
  [
    "default-src 'self'",
    "script-src 'self' blob:",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // The assistant's model router, a visitor's own provider if they choose one, and the merchants' MCP servers.
    `connect-src 'self' https: ${Object.values(origins).join(" ")}`,
    "frame-src 'self'",
    "frame-ancestors 'self'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");

const HOSTED = /https:\/\/(elmbrook|halden|brannock|sorrel)\.demo\.mattering\.ai/g;

async function servePage(env: Env, place: { site: SiteId; origins: Record<SiteId, string> }, request: Request, url: URL): Promise<Response> {
  const site = place.site;
  const asset = await env.ASSETS.fetch(new Request(new URL(`/${site}${url.pathname}`, url), request));
  // Assets redirect /elmbrook/index.html to /elmbrook/: keep the site's own paths.
  if (asset.status >= 300 && asset.status < 400) {
    const to = asset.headers.get("location");
    if (to) return Response.redirect(new URL(to.replace(new RegExp(`^(https?://[^/]+)?/${site}`), ""), url).href, asset.status);
  }
  // The agent files name the hosted sites; anywhere else (this computer), they name where the sites run.
  const local = !url.hostname.endsWith(".demo.mattering.ai") && AGENT_FILES.test(url.pathname) && asset.ok;
  const response = local ? new Response((await asset.text()).replace(HOSTED, (_, id: SiteId) => place.origins[id]), asset) : new Response(asset.body, asset);
  if (local) response.headers.delete("content-length");
  response.headers.set("x-content-type-options", "nosniff");
  response.headers.set("referrer-policy", "strict-origin-when-cross-origin");
  if (AGENT_FILES.test(url.pathname)) response.headers.set("access-control-allow-origin", "*");
  if (url.pathname === "/runtime/sandbox-worker.js") response.headers.set("content-security-policy", "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'");
  else if ((response.headers.get("content-type") ?? "").startsWith("text/html")) response.headers.set("content-security-policy", csp(place.origins));
  return response;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const place = placeOf(url);
    if (!place) return new Response("Not found", { status: 404 });
    if (url.protocol === "http:" && !url.hostname.endsWith("localhost")) return Response.redirect(url.href.replace(/^http:/, "https:"), 301);
    const page = PAGES[place.site];
    if (page?.test(url.pathname) && (request.method === "GET" || request.method === "HEAD")) return servePage(env, place, request, url);
    return env.SITE.get(env.SITE.idFromName(place.site)).fetch(withPlace(request, place));
  },
} satisfies ExportedHandler<Env>;

/** The Durable Object learns its site and the sites' origins from a header only the Worker sets. */
function withPlace(request: Request, place: { site: SiteId; origins: Record<SiteId, string> }): Request {
  const r = new Request(request);
  r.headers.set("x-site-place", JSON.stringify(place));
  return r;
}

/** One site: its app, its data, and the work it runs after answering a request. */
export class Site extends DurableObject<Env> {
  private app?: Promise<{ fetch(r: Request): Promise<Response | undefined>; save?: () => Promise<void> }>;
  private running = new Set<Promise<unknown>>();

  /** Keep the object alive while a tender runs: work is tracked, and an alarm checks back until it is done. */
  private runLater = (work: Promise<unknown>) => {
    const tracked = work.catch((error) => console.error("background work failed", error)).finally(() => this.running.delete(tracked));
    this.running.add(tracked);
    this.ctx.waitUntil(tracked);
    void this.ctx.storage.setAlarm(Date.now() + 20_000);
  };

  async alarm() {
    await (await this.app)?.save?.();
    if (this.running.size) await this.ctx.storage.setAlarm(Date.now() + 20_000);
  }

  private build(place: { site: SiteId; origins: Record<SiteId, string> }) {
    const env = this.env;
    const storage = this.ctx.storage;
    const host = { runLater: this.runLater };
    const merchant = async (make: typeof haldenApp, keys: string | undefined) => {
      const store: DeskStore = await durableStore(storage as never);
      return make({ SITE_ORIGIN: place.origins[place.site], CUSTOMER_ORIGINS: place.origins.elmbrook, ...(keys ? { CUSTOMER_KEYS: keys } : {}), ...(env.MCP_URL ? { MCP_URL: env.MCP_URL } : {}) }, { ...host, store });
    };
    switch (place.site) {
      case "halden":
        return merchant(haldenApp, env.HALDEN_CUSTOMER_KEYS);
      case "brannock":
        return merchant(brannockApp, env.BRANNOCK_CUSTOMER_KEYS);
      case "sorrel":
        return merchant(sorrelApp, env.SORREL_CUSTOMER_KEYS);
      case "elmbrook":
        return this.elmbrook(place);
    }
  }

  private async elmbrook(place: { site: SiteId; origins: Record<SiteId, string> }) {
    const env = this.env;
    const suppliers = (["halden", "brannock", "sorrel"] as const).map((id) => `${id}=${place.origins[id]}`).join(",");
    // Elmbrook's calls to a merchant's agent go to that merchant's Durable Object.
    const toMerchant = (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const target = placeOf(new URL(request.url));
      if (!target || target.site === "elmbrook") return fetch(request);
      return env.SITE.get(env.SITE.idFromName(target.site)).fetch(withPlace(request, { site: target.site, origins: place.origins }));
    }) as typeof fetch;
    const app = elmbrookApp(
      { SITE_ORIGIN: place.origins.elmbrook, SUPPLIERS: suppliers, ...(env.ELMBROOK_SUPPLIER_KEYS ? { SUPPLIER_KEYS: env.ELMBROOK_SUPPLIER_KEYS } : {}), ...(env.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY } : {}), ...(env.MCP_URL ? { MCP_URL: env.MCP_URL } : {}) },
      { runLater: this.runLater, fetchFn: toMerchant },
    );
    const saved = await this.ctx.storage.get<BuyerSnapshot>("buyer");
    if (saved) app.desk.restore(saved);
    const save = () => this.ctx.storage.put("buyer", app.desk.snapshot());
    return {
      async fetch(request: Request) {
        const response = await app.fetch(request);
        if (request.method === "POST") await save();
        return response;
      },
      save,
    };
  }

  async fetch(request: Request): Promise<Response> {
    const place = JSON.parse(request.headers.get("x-site-place") ?? "null") as { site: SiteId; origins: Record<SiteId, string> } | null;
    if (!place) return new Response("Not found", { status: 404 });
    const clean = new Request(request);
    clean.headers.delete("x-site-place");
    this.app ??= Promise.resolve(this.build(place));
    const app = await this.app;
    const response = (await app.fetch(clean)) ?? new Response("Not found", { status: 404 });
    // Elmbrook's page reads its overview every two seconds: save what changed while a tender runs.
    if (place.site === "elmbrook" && this.running.size && request.method === "GET") this.ctx.waitUntil(app.save?.() ?? Promise.resolve());
    return response;
  }
}
