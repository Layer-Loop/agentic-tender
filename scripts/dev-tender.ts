/**
 * Elmbrook's side of a tender, against the merchants running on this machine (npm run dev),
 * over A2A: read each merchant's agent card, ask capacity, start the tender in Mattering,
 * invite the merchants that can supply the whole package, follow each task to the result.
 * What Elmbrook procurement's server will do (build step 6), without its screens.
 *
 *   npx tsx scripts/dev-tender.ts [--window 30]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { A2AClient, LARKFIELD_RISE_2, termSheet } from "../packages/tender/src/index.ts";
import { HOSTED_MCP, connectMcp } from "../packages/tender/src/mattering-mcp.ts";

const keys = JSON.parse(readFileSync(resolve(import.meta.dirname, "../.dev-keys.json"), "utf8")) as Record<string, { origin: string; key: string }>;
const window = Number(process.argv[process.argv.indexOf("--window") + 1]) || 30;
const t0 = performance.now();
const log = (who: string, text: string) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${who}: ${text}`);

const merchants = Object.values(keys).map((k) => new A2AClient(k.origin, k.key));
const invited: A2AClient[] = [];
for (const m of merchants) {
  const agent = await m.discover();
  const cap = await m.capacity(LARKFIELD_RISE_2.id);
  log("Elmbrook", `${agent.name}: can supply the whole package: ${cap.canSupplyWholePackage}`);
  if (cap.canSupplyWholePackage) invited.push(m);
}

const elmbrook = await connectMcp("elmbrook-buying-system", process.env.MCP_URL ?? HOSTED_MCP);
const opened = await elmbrook.call<{ token: string; invites: string[] }>("start_auction", { item: LARKFIELD_RISE_2.title, unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", bidders: invited.length, biddingSeconds: window, reserve: 340_000, reservePrivate: true, decisionDays: 0, organisation: "Elmbrook Homes", terms: termSheet(LARKFIELD_RISE_2) });
log("Elmbrook", `tender open; inviting ${invited.length} merchants over A2A`);
const tasks = await Promise.all(invited.map((m, i) => m.invite(opened.invites[i]!, "larkfield-rise-2")));
await Promise.all(tasks.map((t, i) => invited[i]!.until(t.id, { everyMs: 1_500, onUpdate: (u) => log(invited[i]!.origin.replace(/^https?:\/\//, "").split(".")[0]!, `${u.status.state.replace("TASK_STATE_", "")}: ${u.status.message?.parts[0]?.text ?? ""}`) })));
let r: any;
for (let i = 0; i < 30; i++) {
  r = await elmbrook.call("wait_for_next_round", { token: opened.token, maxSeconds: 20 });
  if (r.state === "finished" && r.agreement) break;
}
log("Elmbrook", `result: ${JSON.stringify({ winner: r.result?.winner, bids: r.result?.bids?.map((b: any) => [b.name, b.amount]) })}; agreement record ${r.agreement ? "present" : "missing"}`);
await elmbrook.close();
