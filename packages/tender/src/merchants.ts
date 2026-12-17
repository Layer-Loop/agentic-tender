/**
 * The three merchants and what their pricing teams have set: each one's own
 * products for Elmbrook's lines, list prices and costs, the trade terms on
 * Elmbrook's account, margin floors, delivery and capacity. Data their people
 * own; the pricing engine (pricing.ts) only applies it. Illustrative figures,
 * all firms fictional.
 */
import type { Category } from "./package.ts";

/** A merchant's own product for one of Elmbrook's lines. Prices in pence, per the line's unit. */
export interface CatalogueItem {
  sku: string;
  name: string;
  listPence: number;
}

/** A customer's trade account: who it is, how its agent is recognised, and its discounts off list. */
export interface TradeAccount {
  customer: string;
  name: string;
  account: string;
  /**
   * How an invitation is known to come from this customer, as the merchant's site establishes it, never from the
   * invitation's own text: the browser origins its agent runs on (Halden's bridge), and the hashes of keys the
   * merchant issued to it (an MCP server). Key hashes are added by the site from its secrets, never kept here.
   */
  origins: string[];
  keyHashes: string[];
  /** Off list, per category. */
  discount: Partial<Record<Category, number>>;
}

export interface MerchantRules {
  id: string;
  name: string;
  /** The categories it ranges: a line outside them cannot be supplied. */
  ranges: Category[];
  catalogue: Record<string, CatalogueItem>;
  /** Cost as a share of list, per category: what the merchant pays its suppliers. */
  cost: Record<Category, number>;
  /** The least margin over cost the pricing team allows, per category: below it the engine will not bid. */
  minMargin: Record<Category, number>;
  /** Extra discount on the whole package's value at or above each threshold (pounds), the largest that applies. */
  volume: { from: number; discount: number }[];
  /** Drops per weekly call-off (heavy masonry comes on its own lorry), and what each drop costs and is charged. */
  delivery: { dropsPerCallOff: number; costPence: number; chargePence: number };
  /** The cost of waiting to be paid: a yearly rate on the price, over the average days to payment. */
  finance: { yearlyRate: number; averageDays: number };
  /** Plots' worth of each category it can deliver in a week from its regional stock, and lead times in days. */
  capacity: { plotsPerWeek: Partial<Record<Category, number>>; leadDays: Partial<Record<Category, number>> };
  accounts: TradeAccount[];
}

const ELMBROOK_ORIGIN = "https://elmbrook.demo.mattering.ai";

const items = (prefix: string, entries: [string, string, number][]): Record<string, CatalogueItem> => Object.fromEntries(entries.map(([line, name, listPence], i) => [line, { sku: `${prefix}-${String(i + 101).padStart(4, "0")}`, name, listPence }]));

export const HALDEN: MerchantRules = {
  id: "halden",
  name: "Halden Builders Merchants",
  ranges: ["masonry", "timber", "sheet", "insulation", "drylining", "roofing", "drainage", "heavyside", "fixings"],
  catalogue: items("HBM", [
    ["MAS-01", "Aircrete block 100 mm 3.6N", 195], ["MAS-02", "Dense block 100 mm 7.3N", 180], ["MAS-03", "SS wall tie 225 mm (250)", 4_500],
    ["MAS-04", "Cavity lintel set", 48_000], ["MAS-05", "DPC 112 mm × 30 m", 1_800], ["TIM-01", "C24 47 × 200 × 4.8 m", 3_200],
    ["TIM-02", "C16 47 × 100 × 4.8 m", 1_200], ["TIM-03", "Batten 25 × 50 × 4.8 m treated", 320], ["SHT-01", "P5 chipboard T&G 22 mm", 1_500],
    ["INS-01", "Cavity batt 100 mm (per m²)", 650], ["INS-02", "PIR board 100 mm", 4_500], ["INS-03", "Loft roll 200 mm (per m²)", 500],
    ["DRY-01", "Plasterboard TE 12.5 mm", 900], ["DRY-02", "Moisture board TE 12.5 mm", 1_400], ["DRY-03", "Multi-finish 25 kg", 1_000],
    ["ROF-01", "Breather membrane 50 m²", 7_500], ["ROF-02", "Dry ridge and verge kit", 12_000], ["DRN-01", "110 mm pipe 3 m", 1_800],
    ["DRN-02", "110 mm fittings pack", 14_000], ["DRN-03", "Inspection chamber 320 mm", 9_500], ["HVY-01", "Cement 25 kg", 650],
    ["HVY-02", "Building sand bulk bag", 5_500], ["FIX-01", "Fixings pack, per house", 35_000],
  ]),
  cost: { masonry: 0.68, timber: 0.64, sheet: 0.66, insulation: 0.62, drylining: 0.68, roofing: 0.6, drainage: 0.58, heavyside: 0.72, fixings: 0.52 },
  minMargin: { masonry: 0.06, timber: 0.08, sheet: 0.08, insulation: 0.07, drylining: 0.06, roofing: 0.1, drainage: 0.12, heavyside: 0.05, fixings: 0.15 },
  volume: [{ from: 250_000, discount: 0.01 }, { from: 300_000, discount: 0.02 }],
  delivery: { dropsPerCallOff: 2, costPence: 8_500, chargePence: 0 },
  finance: { yearlyRate: 0.08, averageDays: 45 },
  capacity: { plotsPerWeek: { masonry: 4, timber: 5, sheet: 5, insulation: 4, drylining: 6, roofing: 6, drainage: 6, heavyside: 8, fixings: 10 }, leadDays: { masonry: 5, timber: 3, insulation: 5 } },
  accounts: [
    {
      customer: "elmbrook-homes",
      name: "Elmbrook Homes",
      account: "HBM-EH-20417",
      origins: [ELMBROOK_ORIGIN],
      keyHashes: [],
      discount: { masonry: 0.17, timber: 0.2, sheet: 0.2, insulation: 0.22, drylining: 0.2, roofing: 0.18, drainage: 0.22, heavyside: 0.12, fixings: 0.25 },
    },
  ],
};

export const BRANNOCK_VALE: MerchantRules = {
  id: "brannock",
  name: "Brannock & Vale",
  ranges: ["masonry", "timber", "sheet", "insulation", "drylining", "roofing", "drainage", "heavyside", "fixings"],
  catalogue: items("BV", [
    ["MAS-01", "Aerated block 100 mm 3.6", 192], ["MAS-02", "Concrete block 100 mm 7.3", 184], ["MAS-03", "Wall tie type 2 225 mm, box 250", 4_650],
    ["MAS-04", "Lintel set, cavity", 46_500], ["MAS-05", "DPC 112 mm", 1_750], ["TIM-01", "Joist C24 47 × 200 4.8 m", 3_150],
    ["TIM-02", "Stud C16 47 × 100 4.8 m", 1_250], ["TIM-03", "Roof batten 25 × 50 4.8 m", 330], ["SHT-01", "Chipboard P5 22 mm T&G", 1_480],
    ["INS-01", "Cavity slab 100 mm (m²)", 670], ["INS-02", "PIR 100 mm board", 4_400], ["INS-03", "Loft roll 200 mm (m²)", 520],
    ["DRY-01", "Plasterboard 12.5 mm TE", 920], ["DRY-02", "MR plasterboard 12.5 mm", 1_380], ["DRY-03", "Finish plaster 25 kg", 980],
    ["ROF-01", "Roof membrane 50 m²", 7_200], ["ROF-02", "Ridge and verge kit", 12_500], ["DRN-01", "Drain pipe 110 mm 3 m", 1_850],
    ["DRN-02", "Drain fittings pack", 13_500], ["DRN-03", "Chamber 320 mm", 9_800], ["HVY-01", "Cement 25 kg", 640],
    ["HVY-02", "Sand bulk bag", 5_700], ["FIX-01", "Sundries pack, per plot", 34_000],
  ]),
  cost: { masonry: 0.69, timber: 0.65, sheet: 0.67, insulation: 0.63, drylining: 0.69, roofing: 0.61, drainage: 0.6, heavyside: 0.73, fixings: 0.54 },
  minMargin: { masonry: 0.07, timber: 0.08, sheet: 0.08, insulation: 0.08, drylining: 0.07, roofing: 0.1, drainage: 0.12, heavyside: 0.06, fixings: 0.15 },
  volume: [{ from: 300_000, discount: 0.015 }],
  delivery: { dropsPerCallOff: 2, costPence: 9_000, chargePence: 4_500 },
  finance: { yearlyRate: 0.085, averageDays: 45 },
  capacity: { plotsPerWeek: { masonry: 3, timber: 4, sheet: 4, insulation: 3, drylining: 5, roofing: 5, drainage: 5, heavyside: 6, fixings: 8 }, leadDays: { masonry: 7, insulation: 7 } },
  accounts: [
    {
      customer: "elmbrook-homes",
      name: "Elmbrook Homes",
      account: "BV-0099312",
      origins: [ELMBROOK_ORIGIN],
      keyHashes: [],
      discount: { masonry: 0.16, timber: 0.19, sheet: 0.19, insulation: 0.21, drylining: 0.2, roofing: 0.18, drainage: 0.2, heavyside: 0.12, fixings: 0.24 },
    },
  ],
};

/** A specialist in timber and sheet: it answers the capacity check, and cannot supply the whole package. */
export const SORREL: MerchantRules = {
  id: "sorrel",
  name: "Sorrel Timber Distribution",
  ranges: ["timber", "sheet"],
  catalogue: items("STD", [["TIM-01", "C24 KD 47 × 200 4.8 m", 3_050], ["TIM-02", "C16 KD 47 × 100 4.8 m", 1_150], ["TIM-03", "Graded batten 25 × 50 4.8 m", 300], ["SHT-01", "P5 22 mm T&G flooring", 1_420]]),
  cost: { masonry: 1, timber: 0.66, sheet: 0.68, insulation: 1, drylining: 1, roofing: 1, drainage: 1, heavyside: 1, fixings: 1 },
  minMargin: { masonry: 0, timber: 0.07, sheet: 0.07, insulation: 0, drylining: 0, roofing: 0, drainage: 0, heavyside: 0, fixings: 0 },
  volume: [],
  delivery: { dropsPerCallOff: 1, costPence: 8_000, chargePence: 0 },
  finance: { yearlyRate: 0.08, averageDays: 45 },
  capacity: { plotsPerWeek: { timber: 6, sheet: 6 }, leadDays: { timber: 2 } },
  accounts: [{ customer: "elmbrook-homes", name: "Elmbrook Homes", account: "STD-11873", origins: [ELMBROOK_ORIGIN], keyHashes: [], discount: { timber: 0.18, sheet: 0.18 } }],
};

export const MERCHANTS: Record<string, MerchantRules> = { halden: HALDEN, brannock: BRANNOCK_VALE, sorrel: SORREL };
