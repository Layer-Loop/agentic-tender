/**
 * A merchant's trading desk over A2A (Agent2Agent protocol 1.0, JSON-RPC binding):
 * headless, HTTP and JSON, for any company's buying agent.
 *
 *   GET  /.well-known/agent-card.json   the agent card
 *   POST /a2a                           SendMessage, GetTask, ListTasks, CancelTask
 *
 * The desk takes structured requests only: each message carries one data part naming
 * a skill. It runs no model, so free text is answered with what it accepts, never read
 * as an instruction.
 *
 *   {"skill": "products"}                        a message back: the products and list prices
 *   {"skill": "capacity", "packageId": "…"}      a message back: whether it can supply the package
 *   {"skill": "tender", "invite": "inv_…"}       a task: priced, bid sealed, won or lost
 *                                                (only with the key the merchant issued, as a Bearer token)
 */
import { randomUUID } from "node:crypto";
import { hashKey, type MerchantDesk, type publicView } from "./desk.ts";
import type { Caller } from "./engine.ts";

export const A2A_VERSION = "1.0";

type TenderView = ReturnType<typeof publicView>;
type TaskState = "TASK_STATE_SUBMITTED" | "TASK_STATE_WORKING" | "TASK_STATE_COMPLETED" | "TASK_STATE_FAILED" | "TASK_STATE_CANCELED" | "TASK_STATE_REJECTED";
type Part = { text: string; mediaType?: string } | { data: unknown; mediaType?: string };
interface Message {
  messageId: string;
  role: "ROLE_USER" | "ROLE_AGENT";
  parts: Part[];
  contextId?: string;
  taskId?: string;
}

/** How a tender's state reads as an A2A task's. */
const STATES: Record<TenderView["state"], TaskState> = {
  pricing: "TASK_STATE_WORKING",
  "awaiting pricing": "TASK_STATE_WORKING",
  bidding: "TASK_STATE_WORKING",
  won: "TASK_STATE_COMPLETED",
  lost: "TASK_STATE_COMPLETED",
  "no winner": "TASK_STATE_COMPLETED",
  ended: "TASK_STATE_COMPLETED",
  declined: "TASK_STATE_REJECTED",
  error: "TASK_STATE_FAILED",
};

export interface A2AOptions {
  /** This site's origin: the card's URLs. */
  origin: string;
  /** A sentence on who the merchant is, for the card. */
  description: string;
  version?: string;
  documentationUrl?: string;
}

export function agentCard(desk: MerchantDesk, options: A2AOptions) {
  const rules = desk.merchant;
  const packages = [...new Set(desk.packages.map((p) => p.pkg.id))];
  return {
    name: `${rules.name} trade desk`,
    description: `${options.description} It answers what ${rules.name} stocks and whether it can supply a package on its schedule, and takes invitations to sealed tenders in Mattering. Prices come only as a sealed bid, from ${rules.name}'s pricing rules. Send one data part naming a skill; free text is not read.`,
    supportedInterfaces: [{ url: `${options.origin}/a2a`, protocolBinding: "JSONRPC", protocolVersion: A2A_VERSION }],
    provider: { organization: rules.name, url: options.origin },
    version: options.version ?? "0.1.0",
    ...(options.documentationUrl ? { documentationUrl: options.documentationUrl } : {}),
    capabilities: { streaming: false, pushNotifications: false, extendedAgentCard: false },
    securitySchemes: { tradeKey: { httpAuthSecurityScheme: { scheme: "Bearer", description: `The key ${rules.name} issued to a trade customer's buying system.` } } },
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      {
        id: "products",
        name: "Products and list prices",
        description: `The products ${rules.name} stocks for housebuilding, with list prices in GBP before trade discount. Send {"skill": "products"}.`,
        tags: ["builders-merchant", "catalogue"],
        examples: ['{"skill": "products"}'],
      },
      {
        id: "capacity",
        name: "Capacity for a package",
        description: `Whether ${rules.name} can supply the whole of a customer's package on its call-off schedule: lines it cannot supply, categories short of weekly capacity, lead time. No prices. The customer the package belongs to, calling with its key, also gets one plot's call-off. Send {"skill": "capacity", "packageId": "…"}.`,
        tags: ["builders-merchant", "capacity", "schedule"],
        examples: packages.map((id) => JSON.stringify({ skill: "capacity", packageId: id })),
      },
      {
        id: "tender",
        name: "Bid in a sealed tender",
        description: `Invite ${rules.name} to a sealed tender in Mattering. Its engine reads the terms from Mattering, checks them against the package it holds for you, prices on your trade terms and seals one bid, with its floor enforced by Mattering. Returns a task: working while it bids, completed with the result once the tender is over, rejected if it declines and why. Send {"skill": "tender", "invite": "inv_…"} with the key ${rules.name} issued to you.`,
        tags: ["builders-merchant", "tender", "sealed-bid", "mattering"],
        examples: ['{"skill": "tender", "invite": "inv_…"}'],
        securityRequirements: [{ schemes: { tradeKey: { list: [] } } }],
      },
    ],
  };
}

const rpcError = (id: unknown, code: number, message: string, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }), { status, headers: { "content-type": "application/json", ...headers } });
const rpcResult = (id: unknown, result: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), { headers: { "content-type": "application/json", ...headers } });
const reply = (parts: Part[], to?: Message): Message => ({ messageId: randomUUID(), role: "ROLE_AGENT", parts, ...(to?.contextId ? { contextId: to.contextId } : {}) });

/** A tender as an A2A task: its state, the latest step as the status message, and the panel's view as the artifact. */
export function taskOf(t: TenderView, contextId?: string) {
  const last = t.activity.at(-1);
  return {
    id: t.reference,
    contextId: contextId ?? t.reference,
    status: {
      state: STATES[t.state],
      timestamp: last?.at ?? t.receivedAt,
      message: reply([{ text: t.reason ?? last?.text ?? "Invitation received." }]),
    },
    artifacts: [{ artifactId: `${t.reference}-status`, name: "tender", parts: [{ data: t, mediaType: "application/json" }] }],
  };
}

export function a2aServer(desk: MerchantDesk, options: A2AOptions) {
  const card = agentCard(desk, options);
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type, a2a-version, a2a-extensions", "access-control-allow-methods": "GET, POST, OPTIONS" };
  /** Which context each tender task belongs to, as the caller named it. */
  const contexts = new Map<string, string>();

  async function sendMessage(id: unknown, params: { message?: Message }, caller: Caller) {
    const message = params.message;
    if (!message || !Array.isArray(message.parts) || typeof message.messageId !== "string") return rpcError(id, -32602, "Invalid parameters: params.message with messageId, role and parts is required", 200, cors);
    const data = message.parts.find((p): p is { data: Record<string, unknown> } => "data" in p && typeof p.data === "object" && p.data !== null)?.data;
    const usage = `Send one data part naming a skill: {"skill": "products"}, {"skill": "capacity", "packageId": "…"} or {"skill": "tender", "invite": "inv_…"}. This desk runs no model: free text is not read.`;
    if (!data) return rpcResult(id, { message: reply([{ text: usage }], message) }, cors);
    if (data.skill === "products") return rpcResult(id, { message: reply([{ data: { merchant: desk.merchant.name, products: desk.products() }, mediaType: "application/json" }], message) }, cors);
    if (data.skill === "capacity") {
      const r = desk.capacityFor(caller, String(data.packageId ?? ""));
      return rpcResult(id, { message: reply(r.ok ? [{ data: r.body, mediaType: "application/json" }] : [{ text: r.reason }], message) }, cors);
    }
    if (data.skill === "tender") {
      if (!caller.keyHash) return rpcError(id, -32600, `The tender skill needs the key ${desk.merchant.name} issued to you, as Authorization: Bearer`, 401, { ...cors, "www-authenticate": "Bearer" });
      const r = await desk.receive(String(data.invite ?? ""), { keyHash: caller.keyHash });
      if (!r.ok) return rpcResult(id, { task: { id: randomUUID(), contextId: message.contextId ?? randomUUID(), status: { state: "TASK_STATE_REJECTED", timestamp: new Date().toISOString(), message: reply([{ text: r.reason }], message) } } }, cors);
      if (message.contextId) contexts.set(r.reference, message.contextId);
      return rpcResult(id, { task: taskOf((await desk.tender(r.reference))!, message.contextId) }, cors);
    }
    return rpcResult(id, { message: reply([{ text: `No skill "${String(data.skill)}". ${usage}` }], message) }, cors);
  }

  return async function handle(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/agent-card.json") {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      return new Response(JSON.stringify(card, null, 2), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300", ...cors } });
    }
    if (url.pathname !== "/a2a") return undefined;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST") return rpcError(null, -32600, "POST JSON-RPC 2.0 requests to this endpoint", 405, cors);
    const version = request.headers.get("a2a-version");
    let body: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return rpcError(null, -32700, "Invalid JSON payload", 200, cors);
    }
    if (body.jsonrpc !== "2.0" || typeof body.method !== "string") return rpcError(body.id, -32600, "Request payload validation error", 200, cors);
    if (version && !/^1(\.\d+)?$/.test(version.trim())) return rpcError(body.id, -32009, `A2A version ${version} is not supported: this agent speaks ${A2A_VERSION}`, 200, cors);
    const auth = request.headers.get("authorization");
    const key = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
    const caller: Caller = key ? { keyHash: hashKey(key) } : {};
    const params = body.params ?? {};
    switch (body.method) {
      case "SendMessage":
        return sendMessage(body.id, params as { message?: Message }, caller);
      case "GetTask": {
        const t = typeof params.id === "string" ? await desk.tender(params.id) : undefined;
        return t ? rpcResult(body.id, taskOf(t, contexts.get(t.reference)), cors) : rpcError(body.id, -32001, "Task not found", 200, cors);
      }
      case "ListTasks": {
        const tasks = (await desk.tenders(Math.min(Number(params.pageSize ?? 20) || 20, 100))).map((t) => taskOf(t, contexts.get(t.reference))).filter((t) => !params.status || t.status.state === params.status).filter((t) => !params.contextId || t.contextId === params.contextId);
        return rpcResult(body.id, { tasks, nextPageToken: "", pageSize: tasks.length, totalSize: tasks.length }, cors);
      }
      case "CancelTask":
        return rpcError(body.id, -32002, "A sealed bid cannot be withdrawn: Mattering holds it until the tender ends", 200, cors);
      case "SendStreamingMessage":
      case "SubscribeToTask":
      case "CreateTaskPushNotificationConfig":
      case "GetTaskPushNotificationConfig":
      case "ListTaskPushNotificationConfigs":
      case "DeleteTaskPushNotificationConfig":
      case "GetExtendedAgentCard":
        return rpcError(body.id, -32004, `${body.method} is not supported by this agent: poll GetTask`, 200, cors);
      default:
        return rpcError(body.id, -32601, "Method not found", 200, cors);
    }
  };
}
