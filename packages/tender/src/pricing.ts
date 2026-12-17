/**
 * The pricing engine: a merchant's rules (merchants.ts) applied to a package
 * (package.ts) for one customer. No model and no judgment: the same package,
 * rules and account always give the same quote. What it gives is the bid and
 * the floor below which the merchant's agent may not go, which Mattering then
 * enforces: the agent joins the tender with the floor as its limit.
 *
 * Amounts are worked in pence and given in whole pounds, as the tender bids.
 */
import type { Category, PackageLine, TenderPackage } from "./package.ts";
import { packageHash, perPlot } from "./package.ts";
import type { MerchantRules, TradeAccount } from "./merchants.ts";

export interface QuotedLine {
  line: string;
  sku: string;
  name: string;
  quantity: number;
  unit: PackageLine["unit"];
  /** Per unit, after the account's discount. */
  unitPence: number;
  /** For the line: list, after discount, the merchant's cost, and the least it accepts. */
  listPence: number;
  netPence: number;
  costPence: number;
  floorPence: number;
}

export interface Shortfall {
  category: Category;
  /** Plots a week the schedule needs, and how many the merchant can deliver. */
  needed: number;
  can: number;
}

export interface CapacityCheck {
  ok: boolean;
  /** Lines it does not range or has no product for. */
  missing: { line: string; description: string }[];
  shortfalls: Shortfall[];
  /** The longest lead time, in days, of the categories it supplies. */
  leadDays: number;
  /** Lines it can supply, by category, for a buyer comparing partial answers. */
  covers: Category[];
}

export interface Quote {
  merchant: string;
  account: string;
  packageId: string;
  packageHash: string;
  capacity: CapacityCheck;
  /** Only when it can supply the whole package on the schedule. */
  bid?: number;
  floor?: number;
  lines: QuotedLine[];
  /** The working, in pounds: what a pricing team would look at. */
  working: { list: number; afterDiscount: number; volumeDiscount: number; deliveryCharge: number; deliveryCost: number; financeCost: number; cost: number; margin: number };
}

/** Rises on the merchant's list prices by category, e.g. { timber: 0.12 } for a 12% timber rise. */
export type ListRises = Partial<Record<Category, number>>;

const pounds = (pence: number) => Math.round(pence / 100);
const down100 = (pence: number) => Math.floor(pence / 10_000) * 100;
const up100 = (pence: number) => Math.ceil(pence / 10_000) * 100;

/** Whether a merchant can supply every line on the schedule: what it ranges, the plots a week it can deliver, lead times. */
export function capacity(rules: MerchantRules, pkg: TenderPackage): CapacityCheck {
  const missing = pkg.lines.filter((l) => !rules.ranges.includes(l.category) || !rules.catalogue[l.id]).map((l) => ({ line: l.id, description: l.description }));
  const needed = Math.max(...pkg.schedule.map((c) => c.plots.length));
  const categories = [...new Set(pkg.lines.map((l) => l.category))].filter((c) => rules.ranges.includes(c));
  const shortfalls = categories.flatMap((category) => {
    const can = rules.capacity.plotsPerWeek[category] ?? 0;
    return can < needed ? [{ category, needed, can }] : [];
  });
  const leadDays = Math.max(0, ...categories.map((c) => rules.capacity.leadDays[c] ?? 0));
  return { ok: missing.length === 0 && shortfalls.length === 0, missing, shortfalls, leadDays, covers: categories };
}

/** The account a customer trades on with this merchant, or none. */
export const accountFor = (rules: MerchantRules, customer: string): TradeAccount | undefined => rules.accounts.find((a) => a.customer === customer);

/**
 * The quote for a package on a customer's account. The bid is the discounted list price, less the volume discount,
 * plus any delivery charge, rounded down to £100; the floor is the merchant's cost plus its least margin per category,
 * the cost of delivery and of waiting to be paid, rounded up to £100. The bid is never below the floor.
 */
export function quote(rules: MerchantRules, pkg: TenderPackage, customer: string, rises: ListRises = {}): Quote {
  const account = accountFor(rules, customer);
  if (!account) throw new Error(`${rules.name} has no trade account for ${customer}`);
  const check = capacity(rules, pkg);
  const lines: QuotedLine[] = [];
  for (const l of pkg.lines) {
    const item = rules.catalogue[l.id];
    if (!item || !rules.ranges.includes(l.category)) continue;
    const listUnit = Math.round(item.listPence * (1 + (rises[l.category] ?? 0)));
    const unitPence = Math.round(listUnit * (1 - (account.discount[l.category] ?? 0)));
    const listPence = listUnit * l.quantity;
    const costPence = Math.round(listPence * rules.cost[l.category]);
    lines.push({ line: l.id, sku: item.sku, name: item.name, quantity: l.quantity, unit: l.unit, unitPence, listPence, netPence: unitPence * l.quantity, costPence, floorPence: Math.round(costPence * (1 + rules.minMargin[l.category])) });
  }
  const sum = (k: "listPence" | "netPence" | "costPence" | "floorPence") => lines.reduce((s, l) => s + l[k], 0);
  const afterDiscount = sum("netPence");
  const tier = [...rules.volume].sort((a, b) => b.from - a.from).find((t) => pounds(afterDiscount) >= t.from);
  const volumeDiscount = Math.round(afterDiscount * (tier?.discount ?? 0));
  const drops = pkg.schedule.length * rules.delivery.dropsPerCallOff;
  const deliveryCharge = drops * rules.delivery.chargePence;
  const deliveryCost = drops * rules.delivery.costPence;
  const price = afterDiscount - volumeDiscount + deliveryCharge;
  const financeCost = Math.round((price * rules.finance.yearlyRate * rules.finance.averageDays) / 365);
  const floor = up100(sum("floorPence") + deliveryCost + financeCost);
  const bid = Math.max(down100(price), floor);
  const cost = sum("costPence") + deliveryCost + financeCost;
  return {
    merchant: rules.id,
    account: account.account,
    packageId: pkg.id,
    packageHash: packageHash(pkg),
    capacity: check,
    ...(check.ok ? { bid, floor } : {}),
    lines,
    working: {
      list: pounds(sum("listPence")),
      afterDiscount: pounds(afterDiscount),
      volumeDiscount: pounds(volumeDiscount),
      deliveryCharge: pounds(deliveryCharge),
      deliveryCost: pounds(deliveryCost),
      financeCost: pounds(financeCost),
      cost: pounds(cost),
      margin: Math.round(((bid * 100 - cost) / (bid * 100)) * 1000) / 1000,
    },
  };
}

/** What a merchant's agent says it can deliver for one plot's call-off: the capacity answer, line by line. */
export function plotCallOff(rules: MerchantRules, pkg: TenderPackage): { line: string; sku?: string; quantity: number; unit: string }[] {
  return pkg.lines.map((l) => ({ line: l.id, ...(rules.catalogue[l.id] && rules.ranges.includes(l.category) ? { sku: rules.catalogue[l.id]!.sku } : {}), quantity: perPlot(pkg, l), unit: l.unit }));
}
