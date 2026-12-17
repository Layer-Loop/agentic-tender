import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { HALDEN, LARKFIELD_RISE_2, MerchantDesk, hashKey, merchantServer, quote, termSheet, type BidderStatus, type TenderTerms, type Venue } from "../packages/tender/src/index.ts";

const ELMBROOK = "https://elmbrook.demo.mattering.ai";
const HALDEN_ORIGIN = "https://halden.demo.mattering.ai";
const KEY = "hk_test_elmbrook_0000000000";

/** Mattering, faked, with the tender held open until the test releases it. */
function fakeVenue(release: Promise<void>): Venue {
  let limit = 0;
  const terms: TenderTerms = { item: "x", unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", sheet: termSheet(LARKFIELD_RISE_2) as NonNullable<TenderTerms["sheet"]> };
  let bid = 0;
  return {
    preview: async () => ({ organiser: "Elmbrook Homes", terms }),
    join: async (_i, l) => ((limit = l), "tok_x"),
    waitForBidding: async () => "open",
    bid: async (_t, amount) => {
      if (amount < limit) throw new Error(`your user's limit lets you bid no less than ${limit} GBP`);
      bid = amount;
    },
    next: async (): Promise<BidderStatus> => (await release, { state: "finished", winner: { name: HALDEN.name, amount: bid }, yourBid: bid }),
  };
}

function setup() {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const work: Promise<unknown>[] = [];
  const desk = new MerchantDesk({
    rules: HALDEN,
    packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }],
    venue: async () => ({ venue: fakeVenue(released), close: async () => {} }),
    customerKeys: { "elmbrook-homes": [hashKey(KEY)] },
    runLater: (w) => void work.push(w),
    engine: { tryBelowFloor: true },
  });
  const handle = merchantServer(desk, { corsOrigins: [ELMBROOK, HALDEN_ORIGIN], origin: HALDEN_ORIGIN });
  const call = async (method: string, path: string, init: { origin?: string; key?: string; body?: unknown } = {}) => {
    const r = (await handle(new Request(`${HALDEN_ORIGIN}${path}`, { method, headers: { "content-type": "application/json", ...(init.origin ? { origin: init.origin } : {}), ...(init.key ? { authorization: `Bearer ${init.key}` } : {}) }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) })))!;
    return { status: r.status, cors: r.headers.get("access-control-allow-origin"), body: (await r.json()) as any };
  };
  return { handle, call, release, work };
}

test("reads: products and capacity for anyone; one plot's call-off only for the customer", async () => {
  const { call } = setup();
  const p = await call("GET", "/api/products", { origin: "https://anyone.example" });
  assert.equal(p.status, 200);
  assert.equal(p.cors, "*");
  assert.equal(p.body.products.length, Object.keys(HALDEN.catalogue).length);
  assert.ok(!JSON.stringify(p.body).match(/cost|discount|margin/i));
  const c = await call("GET", "/api/capacity?package=LR2-PKG-41-80", { origin: ELMBROOK });
  assert.equal(c.status, 200);
  assert.equal(c.body.canSupplyWholePackage, true);
  assert.equal(c.body.perPlotCallOff.length, LARKFIELD_RISE_2.lines.length);
  assert.ok(!JSON.stringify(c.body).match(/listPence|price"/i));
  const anyone = await call("GET", "/api/capacity?package=LR2-PKG-41-80", { origin: "https://anyone.example" });
  assert.equal(anyone.status, 200);
  assert.equal(anyone.body.canSupplyWholePackage, true);
  assert.equal(anyone.body.perPlotCallOff, undefined);
  assert.ok((await call("GET", "/api/capacity?package=LR2-PKG-41-80", { key: KEY })).body.perPlotCallOff);
  assert.equal((await call("GET", "/api/capacity?package=OTHER", { key: KEY })).status, 404);
});

test("an invitation needs the key; the panel hides amounts while the tender runs and never shows the floor", async () => {
  const { call, release, work } = setup();
  assert.equal((await call("POST", "/api/invitations", { origin: ELMBROOK, body: { invite: "inv_abcdef123" } })).status, 401);
  assert.equal((await call("POST", "/api/invitations", { key: "wrong", body: { invite: "inv_abcdef123" } })).status, 403);
  const sent = await call("POST", "/api/invitations", { key: KEY, body: { invite: "inv_abcdef123" } });
  assert.equal(sent.status, 202);
  const ref = sent.body.reference;
  await new Promise((r) => setTimeout(r, 20));
  const running = await call("GET", `/api/tenders/${ref}`);
  assert.equal(running.body.state, "bidding");
  assert.equal(running.body.customer, "Elmbrook Homes");
  assert.ok(!JSON.stringify(running.body).match(/\d{3},\d{3}|inv_/), JSON.stringify(running.body));
  release();
  await Promise.all(work);
  const q = quote(HALDEN, LARKFIELD_RISE_2, "elmbrook-homes");
  const done = await call("GET", "/api/tenders");
  const t = done.body.tenders[0];
  assert.equal(t.state, "won");
  assert.deepEqual(t.result, { yourBid: q.bid, winner: { name: HALDEN.name, amount: q.bid } });
  assert.ok(!JSON.stringify(done.body).includes(String(q.floor)) && !JSON.stringify(done.body).includes(q.floor!.toLocaleString("en-GB")), "the floor is never shown");
  assert.deepEqual(t.activity.map((a: any) => a.kind), ["invitation", "priced", "joined", "refused", "sealed", "result"]);
});

test("the MCP server: the same tools, the invitation only with the key", async () => {
  const { handle, work, release } = setup();
  const connect = async (key?: string) => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${HALDEN_ORIGIN}/mcp`), { fetch: (async (u: string | URL | Request, i?: RequestInit) => (await handle(new Request(u, i)))!) as typeof fetch, ...(key ? { requestInit: { headers: { authorization: `Bearer ${key}` } } } : {}) }));
    return client;
  };
  const anon = await connect();
  assert.deepEqual((await anon.listTools()).tools.map((t) => t.name).sort(), ["award_status", "capacity", "products", "receive_invitation"]);
  const refused = (await anon.callTool({ name: "receive_invitation", arguments: { invite: "inv_abcdef123" } })) as any;
  assert.equal(refused.isError, true);
  assert.equal(JSON.parse(((await anon.callTool({ name: "capacity", arguments: { packageId: "LR2-PKG-41-80" } })) as any).content[0].text).perPlotCallOff, undefined);
  const elmbrook = await connect(KEY);
  const cap = JSON.parse(((await elmbrook.callTool({ name: "capacity", arguments: { packageId: "LR2-PKG-41-80" } })) as any).content[0].text);
  assert.equal(cap.canSupplyWholePackage, true);
  assert.ok(cap.perPlotCallOff);
  const got = JSON.parse(((await elmbrook.callTool({ name: "receive_invitation", arguments: { invite: "inv_abcdef123" } })) as any).content[0].text);
  assert.match(got.reference, /^tnd_/);
  release();
  await Promise.all(work);
  const status = JSON.parse(((await anon.callTool({ name: "award_status", arguments: { reference: got.reference } })) as any).content[0].text);
  assert.equal(status.state, "won");
  await anon.close();
  await elmbrook.close();
});
