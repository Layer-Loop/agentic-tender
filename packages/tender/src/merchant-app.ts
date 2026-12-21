/**
 * A merchant's whole server, as one fetch handler: its public agent (agent card, A2A,
 * MCP, the plain API) and, for a merchant whose people are shown, its order desk's API.
 * Each site (sites/halden, sites/brannock, sites/sorrel) is this with its own rules.
 */
import type { TenderPackage } from "./package.ts";
import type { MerchantRules } from "./merchants.ts";
import { MerchantDesk, type DeskStore } from "./desk.ts";
import { merchantServer } from "./server.ts";
import { deskServer } from "./desk-server.ts";
import { HOSTED_MCP, McpVenue, connectMcp } from "./mattering-mcp.ts";

export interface MerchantEnv {
  /** This site's origin, e.g. https://halden.demo.mattering.ai. */
  SITE_ORIGIN: string;
  /** Customers' pages allowed to read the plain API from a browser, comma-separated. */
  CUSTOMER_ORIGINS?: string;
  /** Hashes of the keys the merchant issued to customers' buying systems: "customer=sha256:…", comma-separated. A secret. */
  CUSTOMER_KEYS?: string;
  MCP_URL?: string;
  /** Demonstration: before its real bid, the engine tries one below its floor, which Mattering refuses. */
  TRY_BELOW_FLOOR?: string;
  /** The order desk: "open" (the demonstration), or the sha256 hash of a desk key. Default "open". */
  DESK_ACCESS?: string;
}

export interface MerchantSite {
  rules: MerchantRules;
  /** One sentence on who the merchant is, for its agent card. */
  description: string;
  packages: { customer: string; pkg: TenderPackage }[];
  /** Whether the merchant's internal order desk is shown. */
  orderDesk: boolean;
}

export function parseKeys(spec: string | undefined): Record<string, string[]> {
  const keys: Record<string, string[]> = {};
  for (const part of (spec ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const at = part.indexOf("=");
    if (at < 1 || !part.slice(at + 1).startsWith("sha256:")) throw new Error(`CUSTOMER_KEYS: "${part.slice(0, 20)}…" is not customer=sha256:…`);
    (keys[part.slice(0, at)] ??= []).push(part.slice(at + 1));
  }
  return keys;
}

export function merchantApp(site: MerchantSite, env: MerchantEnv, host: { store?: DeskStore; runLater?: (w: Promise<unknown>) => void } = {}) {
  const customers = (env.CUSTOMER_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const desk = new MerchantDesk({
    rules: { ...site.rules, accounts: site.rules.accounts.map((a) => ({ ...a, origins: [...new Set([...a.origins, ...customers])] })) },
    packages: site.packages,
    venue: async () => {
      const mcp = await connectMcp(`${site.rules.id}-tender-engine`, env.MCP_URL ?? HOSTED_MCP);
      return { venue: new McpVenue(mcp), close: () => mcp.close() };
    },
    customerKeys: parseKeys(env.CUSTOMER_KEYS),
    ...(host.store ? { store: host.store } : {}),
    ...(host.runLater ? { runLater: host.runLater } : {}),
    engine: { tryBelowFloor: site.orderDesk && env.TRY_BELOW_FLOOR !== "false" },
  });
  const agent = merchantServer(desk, { corsOrigins: [env.SITE_ORIGIN, ...customers], origin: env.SITE_ORIGIN, description: `${site.description} (A fictional merchant, for a demonstration.)` });
  const access = env.DESK_ACCESS && env.DESK_ACCESS !== "open" ? { keyHash: env.DESK_ACCESS } : ("open" as const);
  const orderDesk = site.orderDesk ? deskServer(desk, { origin: env.SITE_ORIGIN, access }) : undefined;
  const pointer = `${site.rules.name}: trade agent (a fictional merchant, for a demonstration)

${site.description}

There is no website here: this address is the merchant's agent.
  Agent card  ${env.SITE_ORIGIN}/.well-known/agent-card.json
  A2A         ${env.SITE_ORIGIN}/a2a   (JSON-RPC, A2A 1.0)
  MCP         ${env.SITE_ORIGIN}/mcp

Source: https://github.com/Layer-Loop/agentic-tender
`;
  return {
    desk,
    async fetch(request: Request): Promise<Response | undefined> {
      const viaAgent = await agent(request);
      if (viaAgent) return viaAgent;
      if (orderDesk) return orderDesk(request);
      const path = new URL(request.url).pathname;
      if (path === "/" || path === "/index.html") return new Response(pointer, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
      return new Response("Not found. This address is a merchant's agent: see /.well-known/agent-card.json\n", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    },
  };
}
