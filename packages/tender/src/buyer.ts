/**
 * A buyer's procurement desk: Elmbrook Homes' side of a tender, on its own server, with
 * no model. Its people work it from Elmbrook procurement (the page); its assistant reads
 * it and may ask to start a tender, which a person confirms.
 *
 * 1. The approved suppliers: each merchant's agent, found by its agent card, and the key
 *    that merchant issued to Elmbrook (a secret, never shown).
 * 2. Capacity: each supplier's agent is asked, over A2A, whether it can supply the whole
 *    package on its schedule. Only those that can are invited.
 * 3. The ceiling: the most Elmbrook will pay, set by its head of procurement. Above her
 *    own approval limit it waits for the commercial director. Elmbrook's own control,
 *    kept here; in Mattering it becomes the tender's private reserve.
 * 4. The tender: started in Mattering with the package's terms and the approved ceiling;
 *    each capable supplier invited over A2A with its key; each followed as an A2A task;
 *    the result, receipt and agreement record read from Mattering as the organiser.
 *
 * The organiser's token, the invitation codes and the suppliers' keys stay here. The
 * assistant's view leaves out the ceiling's amount: the model never sees or passes it.
 */
import { randomBytes } from "node:crypto";
import type { TenderPackage } from "./package.ts";
import { termSheet } from "./package.ts";
import { A2AClient, type A2ATask } from "./a2a-client.ts";
import { HOSTED_MCP, connectMcp, type McpCaller } from "./mattering-mcp.ts";

export interface Supplier {
  id: string;
  /** Where its agent is: the agent card is at /.well-known/agent-card.json. */
  origin: string;
  /** The key the supplier issued to the buyer. Secret. */
  key?: string;
}

export interface SupplierView {
  id: string;
  origin: string;
  card?: { name: string; description?: string; url: string; skills: string[] };
  capacity?: { canSupplyWholePackage: boolean; leadDays?: number; missing: { line: string; description: string }[]; shortfalls: { category: string; needed: number; can: number }[]; covers: string[]; checkedAt: string };
  error?: string;
}

export interface Ceiling {
  amount: number;
  setBy: string;
  setAt: string;
  status: "approved" | "awaiting approval" | "refused";
  /** Who approved it: the head of procurement within her own limit, or the commercial director above it. */
  decidedBy?: string;
  decidedAt?: string;
  reason?: string;
  /** The tender it was used for: one approval, one tender. */
  usedBy?: string;
}

export interface InvitedSupplier {
  supplier: string;
  name: string;
  taskId?: string;
  state: string;
  latest?: string;
  error?: string;
}

export interface BuyerTender {
  id: string;
  startedAt: string;
  startedBy: string;
  packageId: string;
  ceiling: number;
  biddingSeconds: number;
  state: "opening" | "inviting" | "open" | "finished" | "no winner" | "expired" | "error";
  invited: InvitedSupplier[];
  /** From Mattering, as the organiser sees it. */
  phase?: string;
  result?: { winner: { name: string; amount: number } | null; bids: { name: string; amount: number }[]; saving?: number };
  receipt?: unknown;
  agreement?: { hash: string; signedBy: string; agreedAt: string; record?: unknown };
  watchUrl?: string;
  error?: string;
  finishedAt?: string;
}

export interface TrafficLine {
  at: string;
  /** "A2A" to a supplier's agent, or "MCP" to Mattering. */
  via: string;
  to: string;
  request: string;
  outcome: string;
  count?: number;
}

export interface BuyerSnapshot {
  suppliers: SupplierView[];
  ceiling?: Ceiling;
  tenders: BuyerTender[];
  traffic: TrafficLine[];
}

export interface BuyerOptions {
  buyer: { name: string; /** The person who sets the ceiling, and how much she may approve herself. */ head: { name: string; approvalLimit: number }; approver: string };
  pkg: TenderPackage;
  suppliers: Supplier[];
  mcpUrl?: string;
  /** The tender's bid range, in pounds. */
  range?: { minBid: number; maxBid: number };
  runLater?: (work: Promise<unknown>) => void;
  fetchFn?: typeof fetch;
  /** A connection to Mattering as the organiser. */
  connect?: () => Promise<McpCaller>;
  /** How often a supplier's task is read while the tender runs. */
  pollMs?: number;
}

const TRAFFIC_KEPT = 200;
const now = () => new Date().toISOString();

export class BuyerDesk {
  private suppliers = new Map<string, SupplierView>();
  private discovered?: Promise<void>;
  private ceiling?: Ceiling;
  private tenders: BuyerTender[] = [];
  private traffic: TrafficLine[] = [];
  private readonly range: { minBid: number; maxBid: number };

  /** Everything this desk knows, for durable storage: no keys (they come from the site's secrets). */
  snapshot(): BuyerSnapshot {
    return structuredClone({ suppliers: [...this.suppliers.values()], ...(this.ceiling ? { ceiling: this.ceiling } : {}), tenders: this.tenders, traffic: this.traffic });
  }

  /**
   * Back from durable storage. A tender that was running when the server stopped cannot be followed
   * again from here: it is marked as interrupted, and the watch link and each supplier's order desk still
   * show how it ended.
   */
  restore(s: BuyerSnapshot) {
    for (const v of s.suppliers) if (this.suppliers.has(v.id)) this.suppliers.set(v.id, v);
    if (s.ceiling) this.ceiling = s.ceiling;
    this.tenders = s.tenders.map((t) => (["opening", "inviting", "open"].includes(t.state) ? { ...t, state: "error" as const, error: "Elmbrook procurement restarted while this tender ran, so it stopped following it here. Each supplier's own system still has the result." } : t));
    this.traffic = s.traffic;
  }

  constructor(private readonly options: BuyerOptions) {
    for (const s of options.suppliers) this.suppliers.set(s.id, { id: s.id, origin: s.origin });
    this.range = options.range ?? { minBid: 250_000, maxBid: 400_000 };
  }

  get buyer() {
    return this.options.buyer;
  }

  get pkg() {
    return this.options.pkg;
  }

  // ---- What is shown ----

  /** Read each approved supplier's agent card, once, so the page can name its agent before anyone asks about capacity. */
  discover(): Promise<void> {
    return (this.discovered ??= Promise.all(
      this.options.suppliers.map(async (s) => {
        try {
          const agent = await this.client(s).discover();
          const view = this.suppliers.get(s.id)!;
          if (!view.card) view.card = { name: agent.name.replace(/ trade desk$/, ""), url: agent.url, skills: agent.skills };
        } catch {
          // Asked again with capacity, which records the error.
        }
      }),
    ).then(() => {}));
  }

  /** Everything Elmbrook's people see. No keys, no tokens, no invitation codes. */
  overview() {
    void this.discover();
    return {
      buyer: this.options.buyer,
      package: this.options.pkg,
      suppliers: [...this.suppliers.values()],
      ceiling: this.ceiling ?? null,
      range: this.range,
      ready: this.readiness(),
      tenders: this.tenders.map((t) => structuredClone(t)),
      traffic: this.traffic.slice(0, 80),
    };
  }

  /** What the assistant may read: the same, without the ceiling's amount or the bids' working. */
  assistantView() {
    const o = this.overview();
    return {
      buyer: o.buyer.name,
      package: { id: o.package.id, title: o.package.title, site: o.package.site, plots: o.package.plots, lines: o.package.lines.length, schedule: { weeks: o.package.schedule.length, from: o.package.schedule[0]?.from }, delivery: o.package.delivery, payment: o.package.payment },
      suppliers: o.suppliers.map((s) => ({ name: s.card?.name ?? s.id, agentCard: s.card ? `${s.origin}/.well-known/agent-card.json` : null, capacity: s.capacity ? { canSupplyWholePackage: s.capacity.canSupplyWholePackage, leadDays: s.capacity.leadDays, cannotSupply: s.capacity.missing.map((m) => m.description), shortOfCapacity: s.capacity.shortfalls.map((x) => x.category) } : "not checked yet", ...(s.error ? { error: s.error } : {}) })),
      ceiling: o.ceiling ? { status: o.ceiling.usedBy ? `used by ${o.ceiling.usedBy}` : o.ceiling.status, ...(o.ceiling.decidedBy ? { approvedBy: o.ceiling.decidedBy } : {}), note: "The amount is shown only on the page, to Elmbrook's people." } : "not set yet",
      ready: o.ready,
      tenders: o.tenders.map((t) => ({ id: t.id, state: t.state, startedAt: t.startedAt, invited: t.invited.map((i) => ({ merchant: i.name, state: i.state, latest: i.latest })), ...(t.result ? { result: { winner: t.result.winner, bids: t.result.bids } } : {}), ...(t.agreement ? { agreementRecord: { hash: t.agreement.hash, signedBy: t.agreement.signedBy } } : {}), ...(t.watchUrl ? { watchUrl: t.watchUrl } : {}) })),
    };
  }

  /** What still stands between Elmbrook and starting the tender. */
  readiness() {
    const capable = [...this.suppliers.values()].filter((s) => s.capacity?.canSupplyWholePackage);
    const missing: string[] = [];
    if (![...this.suppliers.values()].some((s) => s.capacity)) missing.push("check capacity with the approved suppliers' agents");
    else if (capable.length < 2) missing.push("at least two suppliers that can supply the whole package");
    if (!this.ceiling) missing.push(`${this.options.buyer.head.name.split(",")[0]} sets the ceiling, on the page`);
    else if (this.ceiling.status === "awaiting approval") missing.push(`the ${this.options.buyer.approver} approves the ceiling`);
    else if (this.ceiling.status === "refused") missing.push("a new ceiling: the last one was refused");
    else if (this.ceiling.usedBy) missing.push(`a new ceiling for the next tender: the approved one was used by ${this.ceiling.usedBy}`);
    if (this.tenders.some((t) => ["opening", "inviting", "open"].includes(t.state))) missing.push("the tender already running to finish");
    return { ok: missing.length === 0, missing, invite: capable.map((s) => s.card?.name ?? s.id) };
  }

  // ---- Suppliers ----

  private client(s: Supplier) {
    return new A2AClient(s.origin, s.key, this.logged(s.id));
  }

  /** Read each approved supplier's agent card and ask its agent about capacity for the package, over A2A. */
  async checkCapacity() {
    await Promise.all(
      this.options.suppliers.map(async (s) => {
        const view: SupplierView = { id: s.id, origin: s.origin };
        try {
          const c = this.client(s);
          const agent = await c.discover();
          view.card = { name: agent.name.replace(/ trade desk$/, ""), url: agent.url, skills: agent.skills };
          if (!agent.skills.includes("capacity")) throw new Error("its agent offers no capacity skill");
          const cap = await c.capacity(this.options.pkg.id);
          view.capacity = { canSupplyWholePackage: cap.canSupplyWholePackage === true, ...(typeof cap.leadDays === "number" ? { leadDays: cap.leadDays } : {}), missing: (cap.missing as never) ?? [], shortfalls: (cap.shortfalls as never) ?? [], covers: (cap.covers as never) ?? [], checkedAt: now() };
        } catch (error) {
          view.error = (error as Error).message.slice(0, 200);
        }
        this.suppliers.set(s.id, view);
      }),
    );
    return [...this.suppliers.values()];
  }

  // ---- The ceiling: Elmbrook's own approval ----

  setCeiling(amount: unknown): { ok: true; ceiling: Ceiling } | { ok: false; reason: string } {
    const n = Number(amount);
    if (!Number.isInteger(n)) return { ok: false, reason: "the ceiling is whole pounds" };
    if (n < this.range.minBid || n > this.range.maxBid) return { ok: false, reason: `the ceiling must be within the tender's bid range, £${this.range.minBid.toLocaleString("en-GB")} to £${this.range.maxBid.toLocaleString("en-GB")}` };
    if (this.tenders.some((t) => ["opening", "inviting", "open"].includes(t.state))) return { ok: false, reason: "a tender is running: its ceiling is fixed" };
    const head = this.options.buyer.head;
    const within = n <= head.approvalLimit;
    this.ceiling = { amount: n, setBy: head.name, setAt: now(), status: within ? "approved" : "awaiting approval", ...(within ? { decidedBy: `${head.name}, within her own approval limit`, decidedAt: now() } : {}) };
    return { ok: true, ceiling: this.ceiling };
  }

  decideCeiling(decision: { approve?: unknown; reason?: unknown }): { ok: true; ceiling: Ceiling } | { ok: false; reason: string } {
    if (this.ceiling?.status !== "awaiting approval") return { ok: false, reason: "no ceiling is waiting for approval" };
    const approve = decision.approve === true;
    this.ceiling = { ...this.ceiling, status: approve ? "approved" : "refused", decidedBy: `the ${this.options.buyer.approver}`, decidedAt: now(), ...(!approve && typeof decision.reason === "string" && decision.reason.trim() ? { reason: decision.reason.trim().slice(0, 200) } : {}) };
    return { ok: true, ceiling: this.ceiling };
  }

  /**
   * Start again from a clean page: the suppliers' answers, the ceiling, past tenders and the
   * agent traffic are cleared. Each tender's record stays in Mattering and its public log, and
   * each supplier's own system keeps its side. Refused while a tender runs.
   */
  reset() {
    if (this.tenders.some((t) => ["opening", "inviting", "open"].includes(t.state))) return { ok: false as const, reason: "a tender is running" };
    for (const s of this.options.suppliers) {
      const card = this.suppliers.get(s.id)?.card;
      this.suppliers.set(s.id, { id: s.id, origin: s.origin, ...(card ? { card } : {}) });
    }
    delete this.ceiling;
    this.tenders = [];
    this.traffic = [];
    return { ok: true as const };
  }

  // ---- The tender ----

  /** Start the tender in Mattering and invite the capable suppliers over A2A. Answers at once; the tender runs after. */
  startTender(by: string, biddingSeconds = 60): { ok: true; tender: BuyerTender } | { ok: false; reason: string } {
    const ready = this.readiness();
    if (!ready.ok) return { ok: false, reason: `not yet: ${ready.missing.join("; ")}` };
    if (!Number.isInteger(biddingSeconds) || biddingSeconds < 30 || biddingSeconds > 1800) return { ok: false, reason: "the bidding window is 30 seconds to 30 minutes" };
    const capable = this.options.suppliers.filter((s) => this.suppliers.get(s.id)?.capacity?.canSupplyWholePackage);
    const tender: BuyerTender = {
      id: `tdr_${randomBytes(6).toString("hex")}`,
      startedAt: now(),
      startedBy: by,
      packageId: this.options.pkg.id,
      ceiling: this.ceiling!.amount,
      biddingSeconds,
      state: "opening",
      invited: capable.map((s) => ({ supplier: s.id, name: this.suppliers.get(s.id)?.card?.name ?? s.id, state: "not yet invited" })),
    };
    this.tenders.unshift(tender);
    this.tenders.splice(20);
    this.ceiling!.usedBy = tender.id;
    (this.options.runLater ?? ((w) => void w))(this.run(tender, capable).catch((error) => {
      tender.state = "error";
      tender.error = (error as Error).message.slice(0, 300);
    }));
    return { ok: true, tender: structuredClone(tender) };
  }

  private async run(tender: BuyerTender, capable: Supplier[]) {
    const mcp = await (this.options.connect ?? (() => connectMcp("elmbrook-procurement", this.options.mcpUrl ?? HOSTED_MCP)))();
    const call = async <T>(tool: string, args: Record<string, unknown>, request = tool): Promise<T> => {
      try {
        const r = await mcp.call<T>(tool, args);
        const state = (r as { state?: unknown })?.state;
        this.log({ via: "MCP", to: "Mattering", request, outcome: typeof state === "string" && state ? state : "answered" });
        return r;
      } catch (error) {
        this.log({ via: "MCP", to: "Mattering", request, outcome: `refused: ${(error as Error).message.slice(0, 120)}` });
        throw error;
      }
    };
    try {
      const opened = await call<{ token: string; invites: string[]; watchUrl?: string }>("start_auction", {
        item: this.options.pkg.title,
        unit: "GBP",
        minBid: this.range.minBid,
        maxBid: this.range.maxBid,
        rule: "lowest-bid",
        bidders: capable.length,
        biddingSeconds: tender.biddingSeconds,
        reserve: tender.ceiling,
        reservePrivate: true,
        decisionDays: 0,
        organisation: this.options.buyer.name,
        terms: termSheet(this.options.pkg),
      });
      if (opened.watchUrl) tender.watchUrl = opened.watchUrl;
      tender.state = "inviting";
      // Each supplier gets its own invitation, sent to its agent over A2A with its key.
      await Promise.all(
        capable.map(async (s, i) => {
          const entry = tender.invited.find((x) => x.supplier === s.id)!;
          try {
            const task = await this.client(s).invite(opened.invites[i]!, tender.id);
            entry.taskId = task.id;
            this.followed(entry, task);
          } catch (error) {
            entry.state = "not invited";
            entry.error = (error as Error).message.slice(0, 200);
          }
        }),
      );
      tender.state = "open";
      // Follow each supplier's task, and the tender in Mattering as its organiser, until it is over.
      const follow = Promise.all(
        capable.map(async (s) => {
          const entry = tender.invited.find((x) => x.supplier === s.id)!;
          if (!entry.taskId) return;
          await this.client(s)
            .until(entry.taskId, { everyMs: this.options.pollMs ?? 2_000, onUpdate: (t) => this.followed(entry, t) })
            .then((t) => this.followed(entry, t))
            .catch((error) => (entry.error = (error as Error).message.slice(0, 200)));
        }),
      );
      for (let i = 0; i < 120; i++) {
        const st = await call<any>("wait_for_next_round", { token: opened.token, maxSeconds: 20 }, "wait_for_next_round");
        tender.phase = st.state;
        if (st.watchUrl) tender.watchUrl = st.watchUrl;
        if (st.state === "finished") {
          const bids = ((st.result?.bids ?? []) as { name: string; amount: number }[]).map((b) => ({ name: b.name, amount: b.amount }));
          const winner = st.result?.winner ? { name: st.result.winner.name, amount: st.result.winner.amount } : null;
          tender.result = { winner, bids, ...(winner ? { saving: tender.ceiling - winner.amount } : {}) };
          if (st.receipt) tender.receipt = st.receipt;
          if (st.agreement) tender.agreement = { hash: st.agreement.hash, signedBy: st.agreement.signedBy, agreedAt: st.agreement.agreedAt, ...(st.agreement.record ? { record: st.agreement.record } : {}) };
          // A winner's agreement record follows once the log is cosigned, usually within seconds.
          if (!winner || st.agreement) {
            tender.state = winner ? "finished" : "no winner";
            break;
          }
        }
        if (String(st.state).startsWith("expired")) {
          tender.state = "expired";
          break;
        }
      }
      tender.finishedAt = now();
      await follow;
    } finally {
      await mcp.close().catch(() => {});
    }
  }

  private followed(entry: InvitedSupplier, task: A2ATask) {
    entry.state = task.status.state.replace("TASK_STATE_", "").toLowerCase();
    const text = task.status.message?.parts?.find((p) => typeof p.text === "string")?.text;
    if (text) entry.latest = text.slice(0, 300);
  }

  // ---- Traffic: every call Elmbrook's systems made to a supplier's agent or to Mattering ----

  private log(line: Omit<TrafficLine, "at">) {
    // A repeat of a recent line (polling two suppliers in turn) is counted on that line, moved to the top.
    const i = this.traffic.slice(0, 6).findIndex((x) => x.via === line.via && x.to === line.to && x.request === line.request && x.outcome === line.outcome);
    if (i >= 0) {
      const [same] = this.traffic.splice(i, 1);
      same!.count = (same!.count ?? 1) + 1;
      same!.at = now();
      this.traffic.unshift(same!);
      return;
    }
    this.traffic.unshift({ at: now(), ...line });
    this.traffic.splice(TRAFFIC_KEPT);
  }

  /** A fetch that records each call to a supplier's agent: what was asked and how it ended. Never the key. */
  private logged(supplier: string): typeof fetch {
    const base = this.options.fetchFn ?? fetch;
    return (async (input: string | URL | Request, init?: RequestInit) => {
      const request = new Request(input, init);
      const to = this.suppliers.get(supplier)?.card?.name ?? supplier;
      const path = new URL(request.url).pathname;
      let what = path === "/.well-known/agent-card.json" ? "agent card read" : request.method + " " + path;
      if (path.endsWith("/a2a") || request.method === "POST") {
        const body = (await request.clone().json().catch(() => ({}))) as any;
        const skill = body?.params?.message?.parts?.find?.((p: any) => p?.data?.skill)?.data?.skill;
        if (body?.method) what = `${body.method}${skill ? ` · ${skill}` : ""}`;
      }
      try {
        const response = await base(request);
        let outcome = response.ok ? "answered" : `failed: HTTP ${response.status}`;
        if (what !== "agent card read") {
          const r = (await response.clone().json().catch(() => ({}))) as any;
          const state = r?.result?.task?.status?.state ?? r?.result?.status?.state;
          outcome = r?.error ? `refused: ${String(r.error.message).slice(0, 100)}` : state ? String(state).replace("TASK_STATE_", "").toLowerCase() : "answered";
        }
        this.log({ via: "A2A", to, request: what, outcome });
        return response;
      } catch (error) {
        this.log({ via: "A2A", to, request: what, outcome: `failed: ${(error as Error).message.slice(0, 100)}` });
        throw error;
      }
    }) as typeof fetch;
  }
}
