/**
 * Elmbrook procurement's server: Elmbrook Homes' buying desk (packages/tender/src/buyer.ts),
 * its API for the page, and the model proxy the page's assistant runs on. The page and the
 * assistant's files in public/ are served beside it: by Node locally (scripts/dev.ts), by
 * Workers assets when hosted.
 */
import { BuyerDesk, LARKFIELD_RISE_2, buyerServer, llmProxy, type Supplier } from "../../packages/tender/src/index.ts";

export interface ElmbrookEnv {
  /** This site's origin, e.g. https://elmbrook.demo.mattering.ai. */
  SITE_ORIGIN: string;
  /** Elmbrook's approved suppliers: "id=origin", comma-separated, e.g. "halden=https://halden.demo.mattering.ai". */
  SUPPLIERS: string;
  /** The keys each supplier issued to Elmbrook: "id=key", comma-separated. A secret. */
  SUPPLIER_KEYS?: string;
  /** The assistant's model key: a secret. With none, the chat asks visitors for their own key. */
  ANTHROPIC_API_KEY?: string;
  MCP_URL?: string;
  /** "open" (the demonstration), or the sha256 hash of a key. Default "open". */
  PROCUREMENT_ACCESS?: string;
}

/** The assistant's model: the one the network file names. */
export const MODEL = "claude-haiku-5-5";

export const ELMBROOK = {
  name: "Elmbrook Homes",
  head: { name: "Nadia, head of procurement", approvalLimit: 300_000 },
  approver: "commercial director",
};

function pairs(spec: string | undefined, what: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (spec ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at < 1) throw new Error(`${what}: an entry is not id=value`);
    out[part.slice(0, at)] = part.slice(at + 1);
  }
  return out;
}

export function elmbrookApp(env: ElmbrookEnv, host: { runLater?: (w: Promise<unknown>) => void; /** How Elmbrook's server reaches the suppliers' agents: fetch, unless hosted. */ fetchFn?: typeof fetch } = {}) {
  const origins = pairs(env.SUPPLIERS, "SUPPLIERS");
  const keys = pairs(env.SUPPLIER_KEYS, "SUPPLIER_KEYS");
  const suppliers: Supplier[] = Object.entries(origins).map(([id, origin]) => ({ id, origin, ...(keys[id] ? { key: keys[id] } : {}) }));
  const desk = new BuyerDesk({ buyer: ELMBROOK, pkg: LARKFIELD_RISE_2, suppliers, ...(env.MCP_URL ? { mcpUrl: env.MCP_URL } : {}), ...(host.runLater ? { runLater: host.runLater } : {}), ...(host.fetchFn ? { fetchFn: host.fetchFn } : {}) });
  const access = !env.PROCUREMENT_ACCESS || env.PROCUREMENT_ACCESS === "open" ? ("open" as const) : { keyHash: env.PROCUREMENT_ACCESS };
  const api = buyerServer(desk, { origin: env.SITE_ORIGIN, access });
  const proxy = llmProxy({ base: "/llm/v1", model: MODEL, origins: [env.SITE_ORIGIN], ...(env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : {}) });
  return {
    desk,
    async fetch(request: Request): Promise<Response | undefined> {
      return (await proxy(request)) ?? (await api(request));
    },
  };
}
