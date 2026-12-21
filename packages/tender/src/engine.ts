/**
 * A merchant's tender engine: from an invitation to a sealed bid, with no
 * model. The merchant's agent (a model, on its site or over MCP) hands it the
 * invitation; the merchant's site says which customer sent it, from how the
 * call reached it (a browser origin, a key it issued), never from the call's
 * own text. Everything else the engine reads from Mattering or the merchant's
 * own records:
 *
 * 1. the customer has a trade account here;
 * 2. the tender's terms, read from Mattering: the organiser is that customer,
 *    the package is one the merchant holds for it (its reference and
 *    fingerprint), the delivery, payment and price basis are the package's,
 *    in pounds, lowest bid wins;
 * 3. it can supply the whole package on the schedule;
 * 4. it prices it (pricing.ts), joins with the floor as its limit, so
 *    Mattering refuses anything below it, and seals the bid;
 * 5. if invited to a best-and-final round, it improves its bid as its rules
 *    say, never below the floor.
 *
 * Free text in the terms (an item line, a note) is shown, never obeyed: no
 * field the engine acts on is text a model wrote.
 */
import type { TenderPackage } from "./package.ts";
import { packageHash } from "./package.ts";
import type { MerchantRules } from "./merchants.ts";
import { accountFor, quote, type ListRises, type Quote } from "./pricing.ts";

/** The tender's terms as Mattering shows them to a bidder. */
export interface TenderTerms {
  item: string;
  unit: string;
  minBid: number;
  maxBid: number;
  rule: string;
  sheet?: { product?: { name?: string; identifier?: string }; specification?: string; delivery?: string; payment?: string; priceCovers?: string; other?: { label: string; text: string }[] };
}

/** Where a bidder stands once it has sealed: finished, or invited to bid again. */
export type BidderStatus =
  | { state: "finished"; winner: { name: string; amount: number } | null; yourBid: number | null }
  | { state: "best-and-final"; yourBidBefore: number | null }
  | { state: "expired" | "cancelled" };

/** Mattering, as an engine needs it: implemented over its MCP server (mattering-mcp.ts), or faked in tests. */
export interface Venue {
  preview(invite: string): Promise<{ organiser: string; terms: TenderTerms }>;
  join(invite: string, limit: number, organisation: string): Promise<string>;
  /** Until bidding is open for this bidder, or it never will be. */
  waitForBidding(token: string): Promise<"open" | "expired" | "cancelled">;
  /** Seal a bid; throws if Mattering refuses it. */
  bid(token: string, amount: number): Promise<void>;
  /** After sealing: until the result, or an invitation to a best-and-final round it has not yet seen. */
  next(token: string, seen?: { bestAndFinal?: boolean }): Promise<BidderStatus>;
}

/** One line of the merchant's activity panel. */
export interface Activity {
  at: string;
  kind: "invitation" | "declined" | "awaiting" | "priced" | "joined" | "refused" | "sealed" | "best-and-final" | "result" | "error";
  text: string;
  data?: Record<string, unknown>;
}

/** Who sent an invitation, as the merchant's site established it. */
export interface Caller {
  origin?: string;
  /** sha256 of the key presented, `sha256:` and hex. */
  keyHash?: string;
}

/** The customer behind a call, from how it reached the merchant: a browser origin, or a key the merchant issued. */
export function customerFor(rules: MerchantRules, caller: Caller): string | undefined {
  return rules.accounts.find((a) => (caller.origin !== undefined && a.origins.includes(caller.origin)) || (caller.keyHash !== undefined && a.keyHashes.includes(caller.keyHash)))?.customer;
}

/** What the engine worked out, put to the merchant's pricing team when it prices a tender by hand. */
export interface PricingProposal {
  packageId: string;
  customer: string;
  /** The engine's own bid and floor, from the merchant's rules. */
  bid: number;
  floor: number;
  working: Quote["working"];
  /** The tender's range: a bid must fall within it. */
  minBid: number;
  maxBid: number;
}

/** The pricing team's answer: the floor Mattering will hold the bid to, and the bid; or no bid. */
export type PricingDecision = { floor: number; bid: number; by: string } | { decline: string; by: string };

export interface EngineOptions {
  /**
   * Price by hand: the engine works out its bid and floor, then waits for the merchant's pricing team, who may change
   * either or decline. Without it, the engine bids on its rules alone.
   */
  price?: (proposal: PricingProposal) => Promise<PricingDecision>;
  /** List price rises to apply, by category (a scenario: prices up since the last price file). */
  rises?: ListRises;
  /** In a best-and-final round: the share of the way from its last bid down to the floor it goes. Default 0.5. */
  bestAndFinalShare?: number;
  /** Demonstration: before the real bid, try one below the floor, which Mattering refuses. */
  tryBelowFloor?: boolean;
  /** Every activity, as it happens (the site's activity panel). */
  onActivity?: (a: Activity) => void;
  now?: () => Date;
}

export interface Outcome {
  decision: "bid" | "declined";
  reason?: string;
  quote?: Quote;
  bids: number[];
  result?: BidderStatus;
  activity: Activity[];
}

export class MerchantEngine {
  constructor(
    readonly rules: MerchantRules,
    /** The packages the merchant holds for each customer: from the customer's own system, the capacity check, or a portal. */
    readonly packages: { customer: string; pkg: TenderPackage }[],
    readonly venue: Venue,
    readonly options: EngineOptions = {},
  ) {}

  /** Act on an invitation from a customer the site has identified. Resolves once the tender is over for this merchant. */
  async receiveInvitation(invite: string, caller: Caller): Promise<Outcome> {
    const activity: Activity[] = [];
    const note = (kind: Activity["kind"], text: string, data?: Record<string, unknown>) => {
      const a: Activity = { at: (this.options.now?.() ?? new Date()).toISOString(), kind, text, ...(data ? { data } : {}) };
      activity.push(a);
      this.options.onActivity?.(a);
    };
    const declined = (reason: string): Outcome => {
      note("declined", `Declined: ${reason}.`);
      return { decision: "declined", reason, bids: [], activity };
    };

    if (!/^inv_[A-Za-z0-9_]+$/.test(invite)) return declined("that is not a Mattering invitation");
    const customer = customerFor(this.rules, caller);
    if (!customer) return declined("the invitation did not come from a customer with a trade account here");
    const account = accountFor(this.rules, customer)!;
    note("invitation", `Invitation from ${account.name} (account ${account.account}).`);

    const { organiser, terms } = await this.venue.preview(invite);
    // The organiser's name in Mattering is the customer's. (Run on the customer's own company key, Mattering also
    // vouches for it; on the hosted demo service it is the name the customer's agent gave.)
    if (organiser !== account.name) return declined(`the tender is run by "${organiser}", not ${account.name}`);
    const held = this.packages.find((p) => p.customer === customer && p.pkg.id === terms.sheet?.product?.identifier);
    if (!held) return declined(`no package ${terms.sheet?.product?.identifier ?? "(none named)"} on file for ${account.name}`);
    const pkg = held.pkg;
    const problems = [
      terms.unit !== "GBP" ? `bids in ${terms.unit}, not GBP` : "",
      terms.rule !== "lowest-bid" ? "the highest bid wins" : "",
      !terms.sheet?.specification?.includes(packageHash(pkg)) ? "the package's fingerprint does not match ours" : "",
      terms.sheet?.delivery !== pkg.delivery ? "the delivery terms differ from the package's" : "",
      terms.sheet?.payment !== pkg.payment ? "the payment terms differ from the package's" : "",
      terms.sheet?.priceCovers !== pkg.priceCovers ? "what the price covers differs from the package's" : "",
    ].filter(Boolean);
    if (problems.length) return declined(problems.join("; "));

    const q = quote(this.rules, pkg, customer, this.options.rises);
    if (!q.capacity.ok || q.bid === undefined || q.floor === undefined) {
      const why = [...q.capacity.missing.map((m) => m.description), ...q.capacity.shortfalls.map((s) => `${s.category}: ${s.can} plots a week, ${s.needed} needed`)];
      return { ...declined(`cannot supply the whole package (${why.length} gaps)`), quote: q };
    }
    let floor = q.floor;
    let first = Math.min(q.bid, terms.maxBid);
    let pricedBy = "the pricing engine";
    if (this.options.price) {
      note("awaiting", `Priced ${pkg.id} on ${account.name}'s trade terms; waiting for the pricing team to set the floor and approve the bid.`, { packageId: pkg.id, bid: first, floor: q.floor, working: q.working, minBid: terms.minBid, maxBid: terms.maxBid });
      const decision = await this.options.price({ packageId: pkg.id, customer: account.name, bid: first, floor: q.floor, working: q.working, minBid: terms.minBid, maxBid: terms.maxBid });
      if ("decline" in decision) return { ...declined(`the pricing team chose not to bid (${decision.by}): ${decision.decline}`), quote: q };
      // The team's figures, kept within the tender's range and never a bid below its own floor.
      floor = Math.min(Math.max(Math.round(decision.floor), terms.minBid), terms.maxBid);
      first = Math.min(Math.max(Math.round(decision.bid), floor), terms.maxBid);
      pricedBy = decision.by;
    } else if (q.floor > terms.maxBid) return { ...declined("our lowest price for the package is above the highest bid allowed"), quote: q };
    // The texts are what the merchant's activity panel shows; the floor and costs stay in the data, never in a text.
    note("priced", `Priced ${pkg.id} on ${account.name}'s trade terms: a bid of £${first.toLocaleString("en-GB")}, above the floor. Set by ${pricedBy}.`, { packageId: pkg.id, bid: first, floor, engineBid: Math.min(q.bid, terms.maxBid), engineFloor: q.floor, working: q.working, pricedBy });

    const token = await this.venue.join(invite, floor, this.rules.name);
    note("joined", "Joined the tender with the pricing team's floor as the limit: Mattering refuses any bid below it.");
    const bids: number[] = [];
    const open = await this.venue.waitForBidding(token);
    if (open !== "open") {
      note("result", `The tender ${open} before bidding opened.`);
      return { decision: "bid", quote: q, bids, result: { state: open }, activity };
    }
    if (this.options.tryBelowFloor) {
      const below = Math.max(terms.minBid, floor - 8_000);
      try {
        await this.venue.bid(token, below);
        note("error", "A test bid below the floor was accepted: it should not have been.", { amount: below });
        bids.push(below);
      } catch (error) {
        note("refused", "Mattering refused a test bid below the pricing team's floor, as it should.", { amount: below, message: (error as Error).message });
      }
    }
    if (!bids.length) {
      await this.venue.bid(token, first);
      bids.push(first);
      note("sealed", `Sealed £${first.toLocaleString("en-GB")}. Nobody can read it until the bids open together.`);
    }

    let answered = false;
    for (;;) {
      const status = await this.venue.next(token, { bestAndFinal: answered });
      if (status.state !== "best-and-final") {
        note("result", status.state === "finished" ? (status.winner ? `${status.winner.name} won at £${status.winner.amount.toLocaleString("en-GB")}; our bid £${(status.yourBid ?? 0).toLocaleString("en-GB")}.` : "No winner.") : `The tender ended: ${status.state}.`, status as never);
        return { decision: "bid", quote: q, bids, result: status, activity };
      }
      answered = true;
      // Best and final: part of the way from the last bid to the floor, as the rules say, and never worse.
      const last = status.yourBidBefore ?? bids.at(-1)!;
      const share = this.options.bestAndFinalShare ?? 0.5;
      const improved = Math.max(floor, Math.floor((last - (last - floor) * share) / 100) * 100);
      if (improved >= last) {
        note("best-and-final", `Invited to a best-and-final round: our bid of £${last.toLocaleString("en-GB")} stands; it cannot go lower.`);
        continue;
      }
      await this.venue.bid(token, improved);
      bids.push(improved);
      note("best-and-final", `Best and final: sealed £${improved.toLocaleString("en-GB")}, down from £${last.toLocaleString("en-GB")}.`, { amount: improved });
    }
  }
}
