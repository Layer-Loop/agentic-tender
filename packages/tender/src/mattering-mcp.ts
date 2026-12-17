/**
 * Mattering, as the merchants' engines and Elmbrook's agent reach it: its MCP
 * server (hosted at https://mattering.ai/mcp), called from code with no model.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { BidderStatus, TenderTerms, Venue } from "./engine.ts";

export const HOSTED_MCP = "https://mattering.ai/mcp";

export interface McpCaller {
  call<T = any>(tool: string, args: Record<string, unknown>): Promise<T>;
  close(): Promise<void>;
}

/** Thrown when Mattering refuses a call (a bid below the limit, a wrong invite): its words, as the model would read them. */
export class Refused extends Error {}

export async function connectMcp(name: string, url = HOSTED_MCP, headers: Record<string, string> = {}): Promise<McpCaller> {
  const client = new Client({ name, version: "0.1.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers } }));
  return {
    async call(tool, args) {
      const r = (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean; content?: { text?: string }[]; structuredContent?: unknown };
      const text = r.content?.[0]?.text ?? "";
      if (r.isError) throw new Refused(text.replace(/^Refused: /, ""));
      return (r.structuredContent ?? JSON.parse(text)) as never;
    },
    close: () => client.close(),
  };
}

interface Status {
  state: string;
  bidding?: { phase: "open" | "closed" } | null;
  you?: { youHaveBid?: boolean };
  bestAndFinal?: { invited?: boolean; yourBidBefore?: number };
  result?: { winner: { name: string; amount: number } | null; yourBid?: number | null } | null;
}

/** The engine's view of Mattering, over its MCP server. One connection per merchant. */
export class McpVenue implements Venue {
  constructor(
    private readonly mcp: McpCaller,
    /** How long one wait_for_next_round may block, and how many in a row before giving up. */
    private readonly wait = { seconds: 20, times: 90 },
  ) {}

  async preview(invite: string) {
    const r = await this.mcp.call<{ preview: true; organiser: string; terms: TenderTerms }>("join_auction", { invite });
    return { organiser: r.organiser, terms: r.terms };
  }

  async join(invite: string, limit: number, organisation: string) {
    const r = await this.mcp.call<{ token: string }>("join_auction", { invite, limit, autonomous: true, organisation, termsConfirmed: true });
    return r.token;
  }

  private status(token: string) {
    return this.mcp.call<Status>("wait_for_next_round", { token, maxSeconds: this.wait.seconds });
  }

  async waitForBidding(token: string) {
    for (let i = 0; i < this.wait.times; i++) {
      const s = await this.status(token);
      if (s.bidding?.phase === "open") return "open" as const;
      if (s.state.startsWith("expired")) return "expired" as const;
      if (s.state === "cancelled") return "cancelled" as const;
    }
    throw new Error("bidding did not open in time");
  }

  async bid(token: string, amount: number) {
    await this.mcp.call("place_bid", { token, amount });
  }

  async next(token: string, seen: { bestAndFinal?: boolean } = {}): Promise<BidderStatus> {
    for (let i = 0; i < this.wait.times; i++) {
      const s = await this.status(token);
      if (s.state === "finished") return { state: "finished", winner: s.result?.winner ?? null, yourBid: s.result?.yourBid ?? null };
      if (s.state.startsWith("expired")) return { state: "expired" };
      if (s.state === "cancelled") return { state: "cancelled" };
      // Out of a best-and-final round, or already answered it: wait on for the result.
      if (s.bidding?.phase === "open" && s.bestAndFinal?.invited && !s.you?.youHaveBid && !seen.bestAndFinal) return { state: "best-and-final", yourBidBefore: s.bestAndFinal.yourBidBefore ?? null };
    }
    throw new Error("the tender did not finish in time");
  }
}
