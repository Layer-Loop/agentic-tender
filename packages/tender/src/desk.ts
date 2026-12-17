/**
 * A merchant's tender desk: the invitations it has received, what its engine
 * did with each, and what anyone may see of it. Shared by every merchant's
 * server (Halden's website, Brannock & Vale's MCP server).
 *
 * What is shown, to whom:
 * - anyone (the activity panel, the award_status tool): each tender's
 *   customer, package, state and steps, but no amount, the floor never,
 *   until the tender is over; then the merchant's own bid and the winner;
 * - nobody outside the merchant: the invitation code, the floor, the costs.
 */
import { createHash, randomBytes } from "node:crypto";
import type { TenderPackage } from "./package.ts";
import type { MerchantRules } from "./merchants.ts";
import { MerchantEngine, type Activity, type Caller, type EngineOptions, type Outcome, type Venue } from "./engine.ts";
import { capacity, plotCallOff } from "./pricing.ts";

export const hashKey = (key: string) => `sha256:${createHash("sha256").update(key).digest("hex")}`;

export interface TenderRecord {
  reference: string;
  customer: string;
  receivedAt: string;
  state: "pricing" | "declined" | "bidding" | "won" | "lost" | "no winner" | "ended" | "error";
  packageId?: string;
  reason?: string;
  activity: Activity[];
  /** Set once the tender is over. */
  result?: { yourBid: number | null; winner: { name: string; amount: number } | null };
  /** Private. */
  invite: string;
  floor?: number;
}

/** Where a desk keeps its tenders: in memory for local runs and tests, durable storage when hosted. */
export interface DeskStore {
  get(reference: string): Promise<TenderRecord | undefined>;
  put(record: TenderRecord): Promise<void>;
  /** Newest first. */
  list(limit: number): Promise<TenderRecord[]>;
}

export function memoryStore(): DeskStore {
  const records = new Map<string, TenderRecord>();
  return {
    get: async (r) => structuredClone(records.get(r)),
    put: async (r) => void records.set(r.reference, structuredClone(r)),
    list: async (limit) => [...records.values()].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, limit).map((r) => structuredClone(r)),
  };
}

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
  engine?: Omit<EngineOptions, "onActivity">;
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
const hideAmounts = (text: string) => text.replace(/£[\d,]+/g, "£—").replace(/no less than \d+ GBP/g, "no less than the floor");

export class MerchantDesk {
  private readonly store: DeskStore;
  private readonly rules: MerchantRules;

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
    const engineFor = (venue: Venue, onActivity: (a: Activity) => void) => new MerchantEngine(this.rules, this.options.packages, venue, { ...this.options.engine, onActivity });
    const account = this.customerOf(caller);
    if (!account) return { ok: false, reason: `the invitation did not come from a customer with a trade account at ${this.rules.name}: send it with the key ${this.rules.name} issued to you` };
    const record: TenderRecord = { reference: `tnd_${randomBytes(8).toString("hex")}`, customer: account.name, receivedAt: new Date().toISOString(), state: "pricing", activity: [], invite };
    await this.store.put(record);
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
        const out: Outcome = await engineFor(conn.venue, (a) => {
          void save((r) => {
            r.activity.push(a);
            if (a.kind === "priced") {
              if (typeof a.data?.packageId === "string") r.packageId = a.data.packageId;
              r.floor = a.data?.floor as number;
            }
            if (a.kind === "sealed") r.state = "bidding";
          });
        }).receiveInvitation(invite, caller);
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
