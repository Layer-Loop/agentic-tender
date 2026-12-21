/**
 * Halden's server end to end against Mattering's hosted MCP, in this process: Elmbrook's code
 * starts the tender and sends Halden its invitation over HTTP with the key Halden issued it;
 * Brannock & Vale's engine bids directly; Halden's public tender view is read while the tender runs
 * (amounts hidden) and after (Halden's bid and the winner, never its floor).
 *
 *   npx tsx scripts/live-halden.ts
 */
import { randomBytes } from "node:crypto";
import { BRANNOCK_VALE, LARKFIELD_RISE_2, MerchantEngine, hashKey, quote, termSheet } from "../packages/tender/src/index.ts";
import { HOSTED_MCP, McpVenue, connectMcp } from "../packages/tender/src/mattering-mcp.ts";
import { haldenApp } from "../sites/halden/app.ts";

const MCP = process.env.MCP_URL ?? HOSTED_MCP;
const HALDEN = "https://halden.demo.mattering.ai";
const key = `hk_live_${randomBytes(12).toString("hex")}`;
const work: Promise<unknown>[] = [];
const halden = haldenApp({ SITE_ORIGIN: HALDEN, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(key)}`, MCP_URL: MCP }, { runLater: (w) => void work.push(w) });
const t0 = performance.now();
const log = (who: string, text: string) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${who}: ${text}`);
const get = async (path: string) => (await (await halden.fetch(new Request(`${HALDEN}${path}`)))!.json()) as any;

const elmbrook = await connectMcp("elmbrook-buying-system", MCP);
const opened = await elmbrook.call<{ token: string; invites: string[] }>("start_auction", { item: LARKFIELD_RISE_2.title, unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", bidders: 2, biddingSeconds: 30, reserve: 340_000, reservePrivate: true, decisionDays: 0, organisation: "Elmbrook Homes", terms: termSheet(LARKFIELD_RISE_2) });
log("Elmbrook", "tender open");
const sent = await halden.fetch(new Request(`${HALDEN}/api/invitations`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ invite: opened.invites[0] }) }));
const { reference } = (await sent!.json()) as { reference: string };
log("Elmbrook", `Halden answered ${sent!.status}, reference ${reference}`);

const bv = await connectMcp("brannock-engine", MCP);
const brannock = new MerchantEngine(BRANNOCK_VALE, [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], new McpVenue(bv), { onActivity: (a) => log("Brannock", a.text) }).receiveInvitation(opened.invites[1]!, { origin: "https://elmbrook.demo.mattering.ai" }).catch((e) => log("Brannock", `failed: ${e.message}`));

let shownWhileRunning = "";
for (let i = 0; i < 40; i++) {
  await new Promise((r) => setTimeout(r, 1500));
  const t = await get(`/api/tenders/${reference}`);
  if (t.state === "bidding" && !shownWhileRunning) {
    shownWhileRunning = JSON.stringify(t);
    log("Halden panel", `while running: ${t.activity.map((a: any) => a.text).join(" | ")}`);
  }
  if (["won", "lost", "no winner", "declined", "ended", "error"].includes(t.state)) break;
}
await Promise.all(work);
await brannock;
await bv.close();
const done = await get(`/api/tenders/${reference}`);
log("Halden panel", `after: ${done.state}; ${JSON.stringify(done.result)} ${done.reason ?? ""} :: ${done.activity.map((a: any) => a.kind + ": " + a.text).join(" | ")}`);
const floor = quote({ ...(await import("../packages/tender/src/merchants.ts")).HALDEN }, LARKFIELD_RISE_2, "elmbrook-homes").floor!;
const panel = JSON.stringify(await get("/api/tenders"));
const checks = {
  amountsHiddenWhileRunning: shownWhileRunning !== "" && !/£\d/.test(shownWhileRunning),
  floorNeverShown: !panel.includes(String(floor)) && !panel.includes(floor.toLocaleString("en-GB")),
  inviteNeverShown: !panel.includes(opened.invites[0]!),
  haldenWon: done.state === "won",
};
log("Checks", JSON.stringify(checks));
await elmbrook.close();
process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
