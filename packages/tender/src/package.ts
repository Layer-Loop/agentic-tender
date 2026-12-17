/**
 * Elmbrook Homes' materials package for phase 2 of Larkfield Rise, plots 41
 * to 80: what the merchants are asked to supply, and when. Elmbrook's own
 * data, which its buying agent loads and every merchant's engine prices.
 *
 * Illustrative, and to be checked by someone in housebuilding procurement
 * before we record (open question 5 of the entry spec). Every firm and place
 * is fictional. Bricks, roof tiles and trusses are not in it: a housebuilder
 * usually buys those direct from the makers under national agreements.
 */
import { createHash } from "node:crypto";

export type Category = "masonry" | "timber" | "sheet" | "insulation" | "drylining" | "roofing" | "drainage" | "heavyside" | "fixings";

/** One line of the bill of materials, in Elmbrook's words: a merchant maps it to its own product. */
export interface PackageLine {
  /** Elmbrook's line reference, e.g. "MAS-01". */
  id: string;
  category: Category;
  description: string;
  /** What exactly: size, grade, standard. */
  spec: string;
  unit: "each" | "pack" | "m2" | "length" | "bag" | "bulk bag" | "roll" | "box" | "set";
  /** For the whole phase. */
  quantity: number;
}

/** A week's call-off: the plots whose materials are delivered that week. */
export interface CallOff {
  week: number;
  /** The Monday of the week, ISO date. */
  from: string;
  plots: number[];
}

export interface TenderPackage {
  /** The reference the tender's term sheet names (`product.identifier`). */
  id: string;
  title: string;
  site: { name: string; address: string };
  plots: { from: number; to: number };
  lines: PackageLine[];
  /** Weekly call-offs: each plot's materials arrive in the week its build starts. */
  schedule: CallOff[];
  delivery: string;
  payment: string;
  priceCovers: string;
}

const PLOTS = { from: 41, to: 80 };
const homes = PLOTS.to - PLOTS.from + 1;

/** Per home, for the phase's mix of two-, three- and four-bedroom houses, averaged. */
const PER_HOME: Omit<PackageLine, "quantity">[] = [];
const perHome = new Map<string, number>();
const line = (id: string, category: Category, description: string, spec: string, unit: PackageLine["unit"], each: number) => {
  PER_HOME.push({ id, category, description, spec, unit });
  perHome.set(id, each);
};

line("MAS-01", "masonry", "Aircrete blocks, inner leaf and partitions", "440 × 215 × 100 mm, 3.6 N/mm², to BS EN 771-4", "each", 1_100);
line("MAS-02", "masonry", "Dense concrete blocks, below DPC", "440 × 215 × 100 mm, 7.3 N/mm², to BS EN 771-3", "each", 250);
line("MAS-03", "masonry", "Cavity wall ties", "Stainless steel, type 2, 225 mm, boxes of 250", "box", 4);
line("MAS-04", "masonry", "Steel cavity lintels, assorted", "Galvanised, to BS EN 845-2, sets per house type", "set", 1);
line("MAS-05", "masonry", "Damp-proof course", "Polyethylene, 112 mm × 30 m rolls", "roll", 3);
line("TIM-01", "timber", "Floor joists", "C24 kiln-dried, 47 × 200 mm, 4.8 m lengths", "length", 30);
line("TIM-02", "timber", "Studwork and noggins", "C16 kiln-dried, 47 × 100 mm, 4.8 m lengths", "length", 60);
line("TIM-03", "timber", "Roofing battens", "Treated, 25 × 50 mm, BS 5534 graded, 4.8 m lengths", "length", 120);
line("SHT-01", "sheet", "Chipboard flooring", "P5 moisture-resistant, 22 mm, tongue and groove, 2400 × 600 mm", "each", 32);
line("INS-01", "insulation", "Full-fill cavity wall batts", "Mineral wool, 100 mm, 0.034 W/mK", "m2", 90);
line("INS-02", "insulation", "Ground floor insulation boards", "PIR, 100 mm, 2400 × 1200 mm boards", "each", 16);
line("INS-03", "insulation", "Loft insulation", "Mineral wool roll, 200 mm, 0.044 W/mK", "m2", 45);
line("DRY-01", "drylining", "Plasterboard", "Tapered edge, 12.5 mm, 2400 × 1200 mm", "each", 70);
line("DRY-02", "drylining", "Moisture-resistant plasterboard", "Tapered edge, 12.5 mm, 2400 × 1200 mm", "each", 10);
line("DRY-03", "drylining", "Multi-finish plaster", "25 kg bags", "bag", 30);
line("ROF-01", "roofing", "Breathable roofing membrane", "Low-resistance, 1 × 50 m rolls", "roll", 2);
line("ROF-02", "roofing", "Dry ridge and verge kits", "Per house type, to BS 8612", "set", 1);
line("DRN-01", "drainage", "Underground drainage pipe", "110 mm PVC-U, 3 m lengths, to BS EN 1401", "length", 15);
line("DRN-02", "drainage", "Drainage fittings", "110 mm bends, junctions and couplers, per house pack", "pack", 1);
line("DRN-03", "drainage", "Inspection chambers", "320 mm, PVC-U, with covers", "each", 2);
line("HVY-01", "heavyside", "Cement", "General purpose, 25 kg bags", "bag", 60);
line("HVY-02", "heavyside", "Building sand", "Bulk bags, about 850 kg", "bulk bag", 6);
line("FIX-01", "fixings", "Fixings and sundries", "Nails, screws, joist hangers, straps and adhesives, per house pack", "pack", 1);

/** Two plots a week for 20 weeks, from Monday 1 February 2027. */
function schedule(): CallOff[] {
  const start = Date.UTC(2027, 1, 1);
  const weeks: CallOff[] = [];
  for (let w = 0; w < homes / 2; w++) {
    const plot = PLOTS.from + w * 2;
    weeks.push({ week: w + 1, from: new Date(start + w * 7 * 86_400_000).toISOString().slice(0, 10), plots: [plot, plot + 1] });
  }
  return weeks;
}

export const LARKFIELD_RISE_2: TenderPackage = {
  id: "LR2-PKG-41-80",
  title: "Larkfield Rise phase 2 (plots 41 to 80): build materials package",
  site: { name: "Larkfield Rise", address: "Larkfield Rise, Marsh Lane, Holmes Chapel, Cheshire" },
  plots: PLOTS,
  lines: PER_HOME.map((l) => ({ ...l, quantity: perHome.get(l.id)! * homes })),
  schedule: schedule(),
  delivery: "Weekly call-offs, two plots a week for 20 weeks from Monday 1 February 2027, delivered to site at Larkfield Rise, Cheshire",
  payment: "On Elmbrook's trade account, 30 days from the end of the month of delivery",
  priceCovers: "The whole package as listed, delivered to site on the call-off schedule, excluding VAT",
};

/** A line's quantity for one plot's call-off. */
export const perPlot = (pkg: TenderPackage, line: PackageLine): number => line.quantity / (pkg.plots.to - pkg.plots.from + 1);

/**
 * The package's fingerprint: the hash of its lines, schedule and terms. The tender's term sheet carries it, so a
 * merchant's engine prices exactly the package it holds, or declines.
 */
export function packageHash(pkg: TenderPackage): string {
  const canonical = JSON.stringify({ id: pkg.id, lines: pkg.lines, schedule: pkg.schedule, delivery: pkg.delivery, payment: pkg.payment, priceCovers: pkg.priceCovers });
  return `sha256:${createHash("sha256").update(canonical).digest("hex")}`;
}

/** The term sheet for the tender, as Mattering's MCP takes it (`start_auction`'s `terms`). */
export function termSheet(pkg: TenderPackage): Record<string, unknown> {
  return {
    product: { name: pkg.title, identifier: pkg.id },
    specification: `The ${pkg.lines.length} lines of package ${pkg.id}, fingerprint ${packageHash(pkg)}`,
    delivery: pkg.delivery,
    payment: pkg.payment,
    priceCovers: pkg.priceCovers,
  };
}
