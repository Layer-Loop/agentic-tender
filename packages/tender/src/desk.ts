/**
 * A merchant's tender desk: the invitations it has received, what its engine
 * did with each, and what anyone may see of it. Shared by every merchant's
 * server (Halden's website, Brannock & Vale's MCP server).
 *
 * What is shown, to whom:
 * - anyone (the activity panel, the award_status tool): each tender's
 *   customer, package, state and steps, but no amount, the floor never,
 *   until the tender is over; then the merchant's own bid and the winner;
 * - the merchant's own people (its order desk, internalView): everything but the
 *   invitation code: the engine's working, the floor, the bid, the order once won;
 * - nobody: the invitation code.
 */
import { createHash, randomBytes } from "node:crypto";
import type { TenderPackage } from "./package.ts";
import type { MerchantRules } from "./merchants.ts";
import { MerchantEngine, type Activity, type Caller, type EngineOptions, type Outcome, type PricingDecision, type PricingProposal, type Venue } from "./engine.ts";
import { capacity, plotCallOff } from "./pricing.ts";

export const hashKey = (key: string) => `sha256:${createHash("sha256").update(key).digest("hex")}`;

export interface TenderRecord {
  reference: string;
  customer: string;
  receivedAt: string;
  state: "pricing" | "awaiting pricing" | "declined" | "bidding" | "won" | "lost" | "no winner" | "ended" | "error";
  packageId?: string;
  reason?: string;
  activity: Activity[];
  /** Set once the tender is over. */
  result?: { yourBid: number | null; winner: { name: string; amount: number } | null };
  /** Private. */
  invite: string;
  floor?: number;
  /** Internal: the bid sealed, who set it, and the engine's working. */
  bid?: number;
  pricedBy?: string;
  engine?: { bid: number; floor: number; working: PricingProposal["working"] };
  /** Internal: set while the pricing team is asked to price this tender by hand. */
  awaiting?: PricingProposal & { since: string; until: string };
}

/** The desk's settings, set from the order desk. */
export interface DeskSettings {
  /** The next invitation waits for the pricing team instead of the engine's price; it applies to one tender. */
  priceNextYourself: boolean;
}

/** One request that reached the merchant's agent, for the order desk's traffic view. */
export interface TrafficEntry {
  at: string;
  /** "A2A", "MCP" or "HTTP". */
  via: string;
  /** What was asked: an A2A method and skill, an MCP tool, an HTTP path. */
  request: string;
  /** The customer, when the call carried a key the merchant issued (or, for reads, a customer's browser origin); otherwise "anyone". */
  from: string;
  outcome: string;
  /** The same request repeated (a buyer following a task): counted on one line, not listed again. */
  count?: number;
}

/** Where a desk keeps its tenders: in memory for local runs and tests, durable storage when hosted. */
export interface DeskStore {
  get(reference: string): Promise<TenderRecord | undefined>;
  put(record: TenderRecord): Promise<void>;
  /** Newest first. */
  list(limit: number): Promise<TenderRecord[]>;
  settings(): Promise<DeskSettings>;
  putSettings(settings: DeskSettings): Promise<void>;
  log(entry: TrafficEntry): Promise<void>;
  /** Newest first. */
  traffic(limit: number): Promise<TrafficEntry[]>;
}

const TRAFFIC_KEPT = 200;

export function memoryStore(): DeskStore {
  const records = new Map<string, TenderRecord>();
  let settings: DeskSettings = { priceNextYourself: false };
  const traffic: TrafficEntry[] = [];
  return {
    get: async (r) => structuredClone(records.get(r)),
    put: async (r) => void records.set(r.reference, structuredClone(r)),
    list: async (limit) => [...records.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, limit).map((r) => structuredClone(r)),
    settings: async () => ({ ...settings }),
    putSettings: async (s) => void (settings = { ...s }),
    log: async (e) => {
      const last = traffic[0];
      if (last && last.via === e.via && last.request === e.request && last.from === e.from && last.outcome === e.outcome) {
        last.count = (last.count ?? 1) + 1;
        last.at = e.at;
        return;
      }
      traffic.unshift(e);
      traffic.splice(TRAFFIC_KEPT);
    },
    traffic: async (limit) => traffic.slice(0, limit).map((e) => ({ ...e })),
  };
}

/** Where a hosted desk keeps its data: a Durable Object's storage, or anything with the same get and put. */
export interface KeyValue {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

/**
 * A store kept in memory and written through to durable storage, which it reads once at the start. One
 * writer only, as in a Durable Object: every record under "t:<reference>", the settings and the traffic
 * under their own keys.
 */
export async function durableStore(kv: KeyValue & { list<T>(options: { prefix: string }): Promise<Map<string, T>> }): Promise<DeskStore> {
  const memory = memoryStore();
  for (const record of (await kv.list<TenderRecord>({ prefix: "t:" })).values()) await memory.put(record);
  const settings = await kv.get<DeskSettings>("settings");
  if (settings) await memory.putSettings(settings);
  for (const entry of ((await kv.get<TrafficEntry[]>("traffic")) ?? []).reverse()) await memory.log(entry);
  return {
    ...memory,
    put: async (record) => {
      await memory.put(record);
      await kv.put(`t:${record.reference}`, record);
    },
    putSettings: async (s) => {
      await memory.putSettings(s);
      await kv.put("settings", s);
    },
    log: async (entry) => {
      await memory.log(entry);
      await kv.put("traffic", await memory.traffic(TRAFFIC_KEPT));
    },
  };
}

/** How long the pricing team has to price a tender by hand before the desk declines it. */
export const PRICING_WINDOW_MS = 10 * 60_000;

export interface DeskOptions {
  rules: MerchantRules;
  packages: { customer: string; pkg: TenderPackage }[];
  /** A connection to Mattering for one tender, closed when it is over. */
  venue: () => Promise<{ venue: Venue; close: () => Promise<void> }>;
  store?: DeskStore;
  /** Keys this merchant issued to customers' agents, by customer: hashes, from the site's secrets. */
  customerKeys?: Record<string, string[]>;
  /** Runs a tender after the invitation is answered: a promise in Node, waitUntil or a Durable Object when hosted. */
  runLater?: (work: Promise<unknown>) => void;
  engine?: Omit<EngineOptions, "onActivity" | "price">;
  /** How long the pricing team has to price a tender by hand. Default PRICING_WINDOW_MS. */
  pricingWindowMs?: number;
}

/** A tender as the merchant's own people see it: everything but the invitation code. */
export function internalView(r: TenderRecord) {
  const { invite: _invite, ...rest } = r;
  return rest;
}

/** A tender as anyone may see it: no invite, no floor, no amount before the end. */
export function publicView(r: TenderRecord) {
  const over = r.result !== undefined || ["declined", "ended", "error"].includes(r.state);
  return {
    reference: r.reference,
    customer: r.customer,
    receivedAt: r.receivedAt,
    state: r.state,
    ...(r.packageId ? { packageId: r.packageId } : {}),
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.result ? { result: r.result } : {}),
    activity: r.activity.map((a) => ({ at: a.at, kind: a.kind, text: over ? a.text : hideAmounts(a.text) })),
  };
}

/** While a tender runs, the panel says what happened but not at what price. */
const hideAmounts = (text: string) => text.replace(/£\d{1,3}(?:,\d{3})*(?:\.\d+)?/g, "£—").replace(/no less than \d+ GBP/g, "no less than the floor");

export class MerchantDesk {
  private readonly store: DeskStore;
  private readonly rules: MerchantRules;
  /** Tenders waiting for the pricing team: how to hand the engine their answer. */
  private readonly pending = new Map<string, (d: PricingDecision) => void>();

  constructor(private readonly options: DeskOptions) {
    this.store = options.store ?? memoryStore();
    // The site's keys join the accounts' own: a customer is known by its origin or by a key issued to it.
    this.rules = {
      ...options.rules,
      accounts: options.rules.accounts.map((a) => ({ ...a, keyHashes: [...a.keyHashes, ...(options.customerKeys?.[a.customer] ?? [])] })),
    };
  }

  get merchant() {
    return this.rules;
  }

  get packages() {
    return this.options.packages;
  }

  /**
   * Take an invitation. Answers at once with a reference; the engine prices and bids after, as the tender runs.
   * Refuses a caller who is not a customer, and a malformed invitation, before anything is kept.
   */
  async receive(invite: string, caller: Caller): Promise<{ ok: true; reference: string } | { ok: false; reason: string }> {
    if (!/^inv_[A-Za-z0-9_]{6,80}$/.test(invite)) return { ok: false, reason: "that is not a Mattering invitation (inv_…)" };
    const engineFor = (venue: Venue, onActivity: (a: Activity) => void, price?: EngineOptions["price"]) => new MerchantEngine(this.rules, this.options.packages, venue, { ...this.options.engine, onActivity, ...(price ? { price } : {}) });
    const account = this.customerOf(caller);
    if (!account) return { ok: false, reason: `the invitation did not come from a customer with a trade account at ${this.rules.name}: send it with the key ${this.rules.name} issued to you` };
    const record: TenderRecord = { reference: `tnd_${randomBytes(8).toString("hex")}`, customer: account.name, receivedAt: new Date().toISOString(), state: "pricing", activity: [], invite };
    await this.store.put(record);
    // "Price the next tender yourself" applies to this one tender, then turns itself off.
    const settings = await this.store.settings();
    const byHand = settings.priceNextYourself;
    if (byHand) await this.store.putSettings({ ...settings, priceNextYourself: false });
    const work = (async () => {
      let close = async () => {};
      // One writer per record: each activity is saved in order.
      let saving = Promise.resolve();
      const save = (change: (r: TenderRecord) => void) => {
        saving = saving.then(async () => {
          const r = (await this.store.get(record.reference))!;
          change(r);
          await this.store.put(r);
        });
        return saving;
      };
      try {
        const conn = await this.options.venue();
        close = conn.close;
        const price = byHand
          ? async (proposal: PricingProposal) => {
              const window = this.options.pricingWindowMs ?? PRICING_WINDOW_MS;
              const since = new Date();
              await save((r) => {
                r.state = "awaiting pricing";
                r.packageId = proposal.packageId;
                r.awaiting = { ...proposal, since: since.toISOString(), until: new Date(since.getTime() + window).toISOString() };
              });
              const decision = await new Promise<PricingDecision>((resolve) => {
                const timer = setTimeout(() => resolve({ decline: "no decision within the pricing window", by: "the order desk" }), window);
                // In Node, a tender waiting for its pricing team does not keep the process alive on its own.
                (timer as { unref?: () => void }).unref?.();
                this.pending.set(record.reference, (d) => {
                  clearTimeout(timer);
                  resolve(d);
                });
              });
              this.pending.delete(record.reference);
              await save((r) => {
                delete r.awaiting;
                r.state = "pricing";
              });
              return decision;
            }
          : undefined;
        const out: Outcome = await engineFor(
          conn.venue,
          (a) => {
            void save((r) => {
              r.activity.push(a);
              if (a.kind === "priced") {
                if (typeof a.data?.packageId === "string") r.packageId = a.data.packageId;
                r.floor = a.data?.floor as number;
                r.bid = a.data?.bid as number;
                r.pricedBy = a.data?.pricedBy as string;
                r.engine = { bid: a.data?.engineBid as number, floor: a.data?.engineFloor as number, working: a.data?.working as PricingProposal["working"] };
              }
              if (a.kind === "best-and-final" && typeof a.data?.amount === "number") r.bid = a.data.amount;
              if (a.kind === "sealed") r.state = "bidding";
            });
          },
          price,
        ).receiveInvitation(invite, caller);
        await save((r) => {
          if (out.quote) r.packageId = out.quote.packageId;
          if (out.decision === "declined") {
            r.state = "declined";
            r.reason = out.reason!;
            return;
          }
          const res = out.result;
          if (res?.state === "finished") {
            r.result = { yourBid: res.yourBid, winner: res.winner };
            r.state = !res.winner ? "no winner" : res.winner.name === this.rules.name ? "won" : "lost";
          } else r.state = "ended";
        });
      } catch (error) {
        await save((r) => {
          r.state = "error";
          r.reason = (error as Error).message;
        });
      } finally {
        await close().catch(() => {});
      }
    })();
    (this.options.runLater ?? ((w) => void w))(work);
    return { ok: true, reference: record.reference };
  }

  async tender(reference: string) {
    const r = await this.store.get(reference);
    return r ? publicView(r) : undefined;
  }

  async tenders(limit = 20) {
    return (await this.store.list(limit)).map(publicView);
  }

  // ---- The merchant's own people: the order desk. ----

  /** Every tender as the order desk shows it, with the order for each one won. */
  async internalTenders(limit = 20) {
    return (await this.store.list(limit)).map((r) => ({ ...internalView(r), ...(r.state === "won" ? { order: this.orderFor(r) } : {}) }));
  }

  settings() {
    return this.store.settings();
  }

  async setPriceNextYourself(on: boolean) {
    await this.store.putSettings({ ...(await this.store.settings()), priceNextYourself: on });
    return this.store.settings();
  }

  /**
   * The pricing team's answer for a tender waiting on them. The floor is what Mattering will hold the bid to; the bid
   * must be at or above it and within the tender's range.
   */
  async decide(reference: string, decision: { floor?: unknown; bid?: unknown; decline?: unknown; by?: unknown }): Promise<{ ok: true } | { ok: false; status: number; reason: string }> {
    const r = await this.store.get(reference);
    const resolve = this.pending.get(reference);
    if (!r?.awaiting || !resolve) return { ok: false, status: 409, reason: "that tender is not waiting for the pricing team" };
    const by = typeof decision.by === "string" && decision.by.trim() ? decision.by.trim().slice(0, 60) : "the pricing team";
    if (decision.decline !== undefined) {
      resolve({ decline: typeof decision.decline === "string" && decision.decline.trim() ? decision.decline.trim().slice(0, 200) : "no reason given", by });
      return { ok: true };
    }
    const floor = Number(decision.floor);
    const bid = Number(decision.bid);
    const { minBid, maxBid } = r.awaiting;
    if (!Number.isInteger(floor) || !Number.isInteger(bid)) return { ok: false, status: 400, reason: "the floor and the bid are whole pounds" };
    if (floor < minBid || floor > maxBid) return { ok: false, status: 400, reason: `the floor must be within the tender's range, £${minBid.toLocaleString("en-GB")} to £${maxBid.toLocaleString("en-GB")}` };
    if (bid < floor) return { ok: false, status: 400, reason: "the bid cannot be below the floor: Mattering would refuse it" };
    if (bid > maxBid) return { ok: false, status: 400, reason: `the bid cannot be above the tender's highest bid allowed, £${maxBid.toLocaleString("en-GB")}` };
    resolve({ floor, bid, by });
    return { ok: true };
  }

  /** A won tender's order: the call-offs on the customer's schedule, each week's plots and their share of the price. */
  orderFor(r: TenderRecord) {
    const held = this.options.packages.find((p) => p.pkg.id === r.packageId);
    const price = r.result?.yourBid ?? r.bid;
    if (!held || !price) return undefined;
    const pkg = held.pkg;
    const homes = pkg.plots.to - pkg.plots.from + 1;
    const account = this.rules.accounts.find((a) => a.name === r.customer);
    return {
      customer: r.customer,
      account: account?.account,
      packageId: pkg.id,
      site: pkg.site,
      value: price,
      payment: pkg.payment,
      perPlot: plotCallOff(this.rules, pkg),
      callOffs: pkg.schedule.map((c) => ({ week: c.week, from: c.from, plots: c.plots, value: Math.round((price * c.plots.length) / homes) })),
    };
  }

  /** Record a request that reached the merchant's agent. */
  logTraffic(entry: Omit<TrafficEntry, "at">) {
    return this.store.log({ at: new Date().toISOString(), ...entry });
  }

  traffic(limit = 50) {
    return this.store.traffic(limit);
  }

  /** The customer behind a caller: by a key the merchant issued, or by its page's origin (a browser's word only: reads, never invitations). */
  customerOf(caller: Caller) {
    return this.rules.accounts.find((a) => (caller.keyHash && a.keyHashes.includes(caller.keyHash)) || (caller.origin && a.origins.includes(caller.origin)));
  }

  /**
   * Whether it can supply a package on its schedule. Anyone may ask: the answer has no prices and no quantities.
   * The customer the package belongs to (by key, or from its site) also gets one plot's call-off, line by line.
   */
  capacityFor(caller: Caller, packageId: string) {
    const rules = this.rules;
    const held = this.options.packages.find((p) => p.pkg.id === packageId);
    if (!held) return { ok: false as const, status: 404, reason: `${rules.name} holds no package ${packageId || "(none named)"}` };
    const own = this.customerOf(caller)?.customer === held.customer;
    const check = capacity(rules, held.pkg);
    return {
      ok: true as const,
      status: 200,
      body: {
        merchant: rules.name,
        packageId,
        canSupplyWholePackage: check.ok,
        leadDays: check.leadDays,
        covers: check.covers,
        missing: check.missing,
        shortfalls: check.shortfalls,
        schedule: { weeks: held.pkg.schedule.length, plotsPerWeek: Math.max(...held.pkg.schedule.map((c) => c.plots.length)), from: held.pkg.schedule[0]?.from },
        ...(own ? { perPlotCallOff: plotCallOff(rules, held.pkg) } : {}),
        note: "Capacity only. Prices come in a sealed bid when the customer's tender invites us.",
      },
    };
  }

  /** The merchant's products, with list prices, as its public pages show them. No costs, no trade terms. */
  products() {
    return Object.entries(this.rules.catalogue).map(([line, item]) => {
      const pkgLine = this.options.packages.flatMap((p) => p.pkg.lines).find((l) => l.id === line);
      return { sku: item.sku, name: item.name, category: pkgLine?.category ?? null, unit: pkgLine?.unit ?? null, listPrice: item.listPence / 100 };
    });
  }
}
