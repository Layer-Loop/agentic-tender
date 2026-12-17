/**
 * Halden Builders Merchants' server: its trade desk (the API, the invitation door and the
 * MCP server, from packages/tender) and the model proxy its site pays for. The static site
 * in public/ is served beside it: by Node locally (scripts/dev.ts), by Workers assets when
 * hosted.
 */
import { HALDEN, LARKFIELD_RISE_2, MerchantDesk, llmProxy, merchantServer, type DeskStore } from "../../packages/tender/src/index.ts";
import { HOSTED_MCP, McpVenue, connectMcp } from "../../packages/tender/src/mattering-mcp.ts";

export interface HaldenEnv {
  /** This site's origin, e.g. https://halden.demo.mattering.ai. */
  SITE_ORIGIN: string;
  /** Customers' sites allowed to call the API and the model proxy from a browser, comma-separated. */
  CUSTOMER_ORIGINS?: string;
  /** Hashes of the keys Halden issued to customers' buying systems: "customer=sha256:…", comma-separated. A secret. */
  CUSTOMER_KEYS?: string;
  /** The site's model key: a secret. */
  ANTHROPIC_API_KEY?: string;
  MCP_URL?: string;
  /** Demonstration: before its real bid, the engine tries one below its floor, which Mattering refuses. */
  TRY_BELOW_FLOOR?: string;
}

export const MODEL = "claude-haiku-5-5";

export function parseKeys(spec: string | undefined): Record<string, string[]> {
  const keys: Record<string, string[]> = {};
  for (const part of (spec ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at < 1 || !part.slice(at + 1).startsWith("sha256:")) throw new Error(`CUSTOMER_KEYS: "${part.slice(0, 20)}…" is not customer=sha256:…`);
    (keys[part.slice(0, at)] ??= []).push(part.slice(at + 1));
  }
  return keys;
}

export function haldenApp(env: HaldenEnv, host: { store?: DeskStore; runLater?: (w: Promise<unknown>) => void } = {}) {
  const customers = (env.CUSTOMER_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const desk = new MerchantDesk({
    rules: { ...HALDEN, accounts: HALDEN.accounts.map((a) => ({ ...a, origins: [...new Set([...a.origins, ...customers])] })) },
    packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }],
    venue: async () => {
      const mcp = await connectMcp("halden-tender-engine", env.MCP_URL ?? HOSTED_MCP);
      return { venue: new McpVenue(mcp), close: () => mcp.close() };
    },
    customerKeys: parseKeys(env.CUSTOMER_KEYS),
    ...(host.store ? { store: host.store } : {}),
    ...(host.runLater ? { runLater: host.runLater } : {}),
    engine: { tryBelowFloor: env.TRY_BELOW_FLOOR !== "false" },
  });
  const api = merchantServer(desk, { corsOrigins: [env.SITE_ORIGIN, ...customers], origin: env.SITE_ORIGIN, description: "Halden Builders Merchants is a national builders' merchant supplying housebuilders from four regional distribution centres (fictional, for a demonstration)." });
  const proxy = llmProxy({ base: "/llm/v1", model: MODEL, origins: [env.SITE_ORIGIN, ...customers], ...(env.ANTHROPIC_API_KEY ? { apiKey: env.ANTHROPIC_API_KEY } : {}) });
  return {
    desk,
    async fetch(request: Request): Promise<Response | undefined> {
      return (await proxy(request)) ?? (await api(request));
    },
  };
}
