/**
 * A buyer's side of A2A: find a merchant's agent by its card, ask it things, and invite
 * it to a tender. Code, no model: Elmbrook's buying system uses it server side, with the
 * keys each merchant issued to Elmbrook.
 */
import { randomUUID } from "node:crypto";
import { A2A_VERSION } from "./a2a.ts";

export interface A2ATask {
  id: string;
  contextId?: string;
  status: { state: string; timestamp?: string; message?: { parts: ({ text?: string; data?: unknown })[] } };
  artifacts?: { artifactId: string; name?: string; parts: ({ data?: unknown; text?: string })[] }[];
}

export class A2AError extends Error {
  constructor(readonly code: number, message: string) {
    super(message);
  }
}

export interface MerchantAgent {
  name: string;
  url: string;
  skills: string[];
}

export class A2AClient {
  private card?: { name: string; supportedInterfaces: { url: string; protocolBinding: string; protocolVersion: string }[]; skills: { id: string }[] };
  private rpcId = 0;

  constructor(
    /** The merchant's site, e.g. https://halden.demo.mattering.ai. */
    readonly origin: string,
    /** The key the merchant issued to this buyer, for the tender skill. */
    private readonly key?: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Read the agent card and pick its JSON-RPC interface. */
  async discover(): Promise<MerchantAgent> {
    const r = await this.fetchFn(new URL("/.well-known/agent-card.json", this.origin));
    if (!r.ok) throw new A2AError(r.status, `no agent card at ${this.origin} (${r.status})`);
    this.card = (await r.json()) as NonNullable<A2AClient["card"]>;
    const iface = this.card.supportedInterfaces.find((i) => i.protocolBinding === "JSONRPC" && i.protocolVersion.split(".")[0] === A2A_VERSION.split(".")[0]);
    if (!iface) throw new A2AError(-32009, `${this.card.name} offers no A2A ${A2A_VERSION} JSON-RPC interface`);
    return { name: this.card.name, url: iface.url, skills: this.card.skills.map((s) => s.id) };
  }

  /** Every call carries the buyer's key when it has one: the merchant knows who is asking, as with any trade account. */
  private async rpc<T>(method: string, params: unknown): Promise<T> {
    if (!this.card) await this.discover();
    const url = this.card!.supportedInterfaces.find((i) => i.protocolBinding === "JSONRPC")!.url;
    const r = await this.fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json", "a2a-version": A2A_VERSION, ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++this.rpcId, method, params }),
    });
    const body = (await r.json()) as { result?: T; error?: { code: number; message: string } };
    if (body.error) throw new A2AError(body.error.code, body.error.message);
    return body.result as T;
  }

  /** Send one structured request; the answer is a message or a task. */
  private send(data: Record<string, unknown>, contextId?: string) {
    return this.rpc<{ message?: { parts: ({ data?: unknown; text?: string })[] }; task?: A2ATask }>("SendMessage", { message: { messageId: randomUUID(), role: "ROLE_USER", parts: [{ data, mediaType: "application/json" }], ...(contextId ? { contextId } : {}) } });
  }

  private static dataOf(r: { message?: { parts: ({ data?: unknown; text?: string })[] } }) {
    const part = r.message?.parts[0];
    if (part?.data !== undefined) return part.data as Record<string, unknown>;
    throw new A2AError(0, part?.text ?? "no answer");
  }

  async capacity(packageId: string) {
    return A2AClient.dataOf(await this.send({ skill: "capacity", packageId }));
  }

  async products() {
    return A2AClient.dataOf(await this.send({ skill: "products" }));
  }

  /** Invite the merchant to a tender: a task, working while it bids. */
  async invite(invite: string, contextId?: string): Promise<A2ATask> {
    const r = await this.send({ skill: "tender", invite }, contextId);
    if (!r.task) throw new A2AError(0, "the merchant answered without a task");
    return r.task;
  }

  task(id: string) {
    return this.rpc<A2ATask>("GetTask", { id });
  }

  /** Poll a task until it is completed, rejected, failed or cancelled. */
  async until(id: string, { everyMs = 2_000, timeoutMs = 15 * 60_000, onUpdate }: { everyMs?: number; timeoutMs?: number; onUpdate?: (t: A2ATask) => void } = {}): Promise<A2ATask> {
    const end = Date.now() + timeoutMs;
    let last = "";
    for (;;) {
      const t = await this.task(id);
      const seen = `${t.status.state}:${t.status.timestamp}`;
      if (seen !== last) {
        last = seen;
        onUpdate?.(t);
      }
      if (["TASK_STATE_COMPLETED", "TASK_STATE_REJECTED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED"].includes(t.status.state)) return t;
      if (Date.now() > end) throw new A2AError(0, `task ${id} still ${t.status.state} after ${timeoutMs / 1000} s`);
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
}
