/**
 * The tender headless, over A2A, against Mattering's hosted MCP: no browser, no model.
 * Elmbrook's buying system reads each merchant's agent card, asks capacity, starts the
 * tender in Mattering, and invites each merchant over A2A with the key that merchant
 * issued it; then it follows each merchant's task to the result. Both merchants' servers
 * run in this process, on their hosted addresses.
 *
 *   npx tsx scripts/live-a2a.ts
 */
import { randomBytes } from "node:crypto";
import { A2AClient, BRANNOCK_VALE, LARKFIELD_RISE_2, MerchantDesk, hashKey, merchantServer, termSheet } from "../packages/tender/src/index.ts";
import { HOSTED_MCP, McpVenue, connectMcp } from "../packages/tender/src/mattering-mcp.ts";
import { haldenApp } from "../sites/halden/app.ts";

const MCP = process.env.MCP_URL ?? HOSTED_MCP;
const HALDEN = "https://halden.demo.mattering.ai";
const BRANNOCK = "https://brannock.demo.mattering.ai";
const keys = { halden: `hk_${randomBytes(12).toString("hex")}`, brannock: `bv_${randomBytes(12).toString("hex")}` };
const work: Promise<unknown>[] = [];
const runLater = (w: Promise<unknown>) => void work.push(w);

const halden = haldenApp({ SITE_ORIGIN: HALDEN, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(keys.halden)}`, MCP_URL: MCP }, { runLater });
const bvDesk = new MerchantDesk({ rules: BRANNOCK_VALE, packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], venue: async () => { const m = await connectMcp("brannock-engine", MCP); return { venue: new McpVenue(m), close: () => m.close() }; }, customerKeys: { "elmbrook-homes": [hashKey(keys.brannock)] }, runLater });
const brannock = merchantServer(bvDesk, { corsOrigins: [], origin: BRANNOCK, description: "Brannock & Vale is a national builders' merchant (fictional, for a demonstration)." });
/** The two merchants' servers, reached by their addresses, in this process. */
const net = (async (u: string | URL | Request, i?: RequestInit) => {
  const r = new Request(u, i);
  const res = r.url.startsWith(HALDEN) ? await halden.fetch(r) : r.url.startsWith(BRANNOCK) ? await brannock(r) : undefined;
  return res ?? new Response("not found", { status: 404 });
}) as typeof fetch;

const t0 = performance.now();
const log = (who: string, text: string) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${who}: ${text}`);

const merchants = [new A2AClient(HALDEN, keys.halden, net), new A2AClient(BRANNOCK, keys.brannock, net)];
for (const m of merchants) {
  const agent = await m.discover();
  const cap = await m.capacity(LARKFIELD_RISE_2.id);
  log("Elmbrook", `${agent.name} (A2A at ${agent.url}; skills ${agent.skills.join(", ")}): can supply ${LARKFIELD_RISE_2.id}: ${cap.canSupplyWholePackage}, lead ${cap.leadDays} days`);
}

const elmbrook = await connectMcp("elmbrook-buying-system", MCP);
const opened = await elmbrook.call<{ token: string; invites: string[] }>("start_auction", { item: LARKFIELD_RISE_2.title, unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", bidders: 2, biddingSeconds: 30, reserve: 340_000, reservePrivate: true, decisionDays: 0, organisation: "Elmbrook Homes", terms: termSheet(LARKFIELD_RISE_2) });
log("Elmbrook", "tender open in Mattering; inviting both merchants over A2A");
const tasks = await Promise.all(merchants.map((m, i) => m.invite(opened.invites[i]!, "larkfield-rise-2")));
const finals = await Promise.all(tasks.map((t, i) => merchants[i]!.until(t.id, { everyMs: 1_500, onUpdate: (u) => log(merchants[i]!.origin.replace("https://", "").split(".")[0]!, `${u.status.state}: ${u.status.message?.parts[0]?.text ?? ""}`) })));
await Promise.all(work);
let r: any;
for (let i = 0; i < 30; i++) {
  r = await elmbrook.call("wait_for_next_round", { token: opened.token, maxSeconds: 20 });
  if (r.state === "finished" && r.agreement) break;
}
log("Elmbrook", `Mattering's result: ${JSON.stringify({ winner: r.result?.winner, bids: r.result?.bids?.map((b: any) => [b.name, b.amount]) })}; agreement record ${r.agreement ? "present" : "missing"}`);
await elmbrook.close();
const ok = finals.every((t) => t.status.state === "TASK_STATE_COMPLETED") && r.result?.bids?.length === 2 && r.agreement;
console.log(ok ? "\nAs expected: both merchants bid over A2A, the tender settled in Mattering, with its agreement record." : "\nNot as expected: read the log above.");
process.exitCode = ok ? 0 : 1;
