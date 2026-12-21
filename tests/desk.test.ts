import assert from "node:assert/strict";
import { test } from "node:test";
import { HALDEN, LARKFIELD_RISE_2, hashKey, merchantApp, quote, termSheet, type BidderStatus, type MerchantDesk, type TenderTerms, type Venue } from "../packages/tender/src/index.ts";

const ORIGIN = "https://halden.demo.mattering.ai";
const KEY = "hk_test_elmbrook_0000000000";

/** Mattering, faked: records the floor the merchant joined with and the bids, refuses any below the floor. */
function fakeVenue(release: Promise<void>, seen: { limit?: number; bids: number[] }): Venue {
  const terms: TenderTerms = { item: "x", unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", sheet: termSheet(LARKFIELD_RISE_2) as NonNullable<TenderTerms["sheet"]> };
  return {
    preview: async () => ({ organiser: "Elmbrook Homes", terms }),
    join: async (_i, l) => ((seen.limit = l), "tok_x"),
    waitForBidding: async () => "open",
    bid: async (_t, amount) => {
      if (amount < seen.limit!) throw new Error(`your user's limit lets you bid no less than ${seen.limit} GBP`);
      seen.bids.push(amount);
    },
    next: async (): Promise<BidderStatus> => (await release, { state: "finished", winner: { name: HALDEN.name, amount: seen.bids.at(-1)! }, yourBid: seen.bids.at(-1)! }),
  };
}

function setup(orderDesk = true) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const work: Promise<unknown>[] = [];
  const seen: { limit?: number; bids: number[] } = { bids: [] };
  const app = merchantApp({ rules: HALDEN, description: "Halden (test).", packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], orderDesk }, { SITE_ORIGIN: ORIGIN, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(KEY)}` }, { runLater: (w) => void work.push(w) });
  // The venue is Mattering faked, in place of the hosted MCP.
  (app.desk as unknown as { options: { venue: unknown } }).options.venue = async () => ({ venue: fakeVenue(released, seen), close: async () => {} });
  const call = async (method: string, path: string, init: { origin?: string; key?: string; body?: unknown; type?: string } = {}) => {
    const r = (await app.fetch(new Request(`${ORIGIN}${path}`, { method, headers: { "content-type": init.type ?? "application/json", ...(init.origin ? { origin: init.origin } : {}), ...(init.key ? { authorization: `Bearer ${init.key}` } : {}) }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) })))!;
    const text = await r.text();
    let body: any = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: r.status, cors: r.headers.get("access-control-allow-origin"), body };
  };
  const until = async (test: (o: any) => boolean) => {
    for (let i = 0; i < 100; i++) {
      const o = (await call("GET", "/desk/api/overview")).body;
      if (test(o)) return o;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("timed out");
  };
  return { app, call, release, work, seen, until, desk: app.desk as MerchantDesk };
}

test("the order desk: everything Halden's people need, but never the invitation code", async () => {
  const { call, release, work } = setup();
  const sent = await call("POST", "/api/invitations", { key: KEY, body: { invite: "inv_secretcode123" } });
  assert.equal(sent.status, 202);
  release();
  await Promise.all(work);
  const q = quote(HALDEN, LARKFIELD_RISE_2, "elmbrook-homes");
  const o = (await call("GET", "/desk/api/overview")).body;
  const t = o.tenders[0];
  assert.equal(t.state, "won");
  assert.equal(t.floor, q.floor);
  assert.equal(t.bid, q.bid);
  assert.equal(t.pricedBy, "the pricing engine");
  assert.equal(t.engine.working.cost, q.working.cost);
  assert.ok(!JSON.stringify(o).includes("inv_secretcode123"), "the invitation code is never shown");
  // The order: the customer's schedule, each week's plots and their share of the price.
  assert.equal(o.orders.length, 1);
  assert.equal(o.orders[0].callOffs.length, LARKFIELD_RISE_2.schedule.length);
  const total = o.orders[0].callOffs.reduce((s: number, c: any) => s + c.value, 0);
  assert.ok(Math.abs(total - q.bid!) <= LARKFIELD_RISE_2.schedule.length, `${total} vs ${q.bid}`);
  assert.deepEqual(o.agent, { card: `${ORIGIN}/.well-known/agent-card.json`, a2a: `${ORIGIN}/a2a`, mcp: `${ORIGIN}/mcp` });
  // The public view of the same tender still hides the floor.
  assert.ok(!JSON.stringify((await call("GET", "/api/tenders")).body).includes(q.floor!.toLocaleString("en-GB")));
});

test("the order desk is for Halden's own page: not another site's, and only JSON", async () => {
  const { call } = setup();
  assert.equal((await call("GET", "/desk/api/overview", { origin: "https://elmbrook.demo.mattering.ai" })).status, 403);
  assert.equal((await call("GET", "/desk/api/overview", { origin: ORIGIN })).cors, null);
  assert.equal((await call("POST", "/desk/api/settings", { body: { priceNextYourself: true }, type: "text/plain" })).status, 415);
  assert.equal((await call("POST", "/desk/api/settings", { body: { priceNextYourself: "yes" } })).status, 400);
});

test("price it yourself: the next tender waits for the pricing team, whose floor Mattering holds the bid to", async () => {
  const { call, release, work, seen, until } = setup();
  assert.equal((await call("POST", "/desk/api/settings", { body: { priceNextYourself: true } })).body.settings.priceNextYourself, true);
  const ref = (await call("POST", "/api/invitations", { key: KEY, body: { invite: "inv_abcdef123" } })).body.reference;
  const o = await until((x) => x.tenders[0]?.awaiting);
  // It applies to one tender only.
  assert.equal(o.settings.priceNextYourself, false);
  const a = o.tenders[0].awaiting;
  const q = quote(HALDEN, LARKFIELD_RISE_2, "elmbrook-homes");
  assert.equal(a.floor, q.floor);
  assert.equal(a.bid, q.bid);
  // The public view says only that it is waiting.
  const pub = (await call("GET", `/api/tenders/${ref}`)).body;
  assert.equal(pub.state, "awaiting pricing");
  // Amounts only: the reference is random hex, which can hold six digits in a row.
  assert.ok(!JSON.stringify({ ...pub, reference: undefined }).match(/\b\d{6}\b|\d{3},\d{3}/), JSON.stringify(pub));
  // Checked before it reaches the engine.
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { floor: 320_000, bid: 310_000 } })).status, 400);
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { floor: 320_000, bid: 410_000 } })).status, 400);
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { floor: 320_000.5, bid: 330_000 } })).status, 400);
  assert.equal((await call("POST", `/desk/api/tenders/tnd_0000000000000000/decision`, { body: { floor: 320_000, bid: 330_000 } })).status, 409);
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { floor: 320_000, bid: 331_500, by: "Halden's pricing team" } })).status, 200);
  await until((x) => x.tenders[0].state === "bidding");
  assert.equal(seen.limit, 320_000, "Mattering holds the bid to the team's floor");
  release();
  await Promise.all(work);
  const t = (await call("GET", "/desk/api/overview")).body.tenders[0];
  assert.equal(t.state, "won");
  assert.equal(t.bid, 331_500);
  assert.equal(t.floor, 320_000);
  assert.equal(t.pricedBy, "Halden's pricing team");
  assert.equal(seen.bids.at(-1), 331_500);
  assert.ok(t.activity.some((x: any) => x.kind === "refused"), "the try below the team's floor is refused");
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { floor: 320_000, bid: 330_000 } })).status, 409);
});

test("price it yourself: the team may decline, and the customer is told why", async () => {
  const { call, work, until } = setup();
  await call("POST", "/desk/api/settings", { body: { priceNextYourself: true } });
  const ref = (await call("POST", "/api/invitations", { key: KEY, body: { invite: "inv_abcdef123" } })).body.reference;
  await until((x) => x.tenders[0]?.awaiting);
  assert.equal((await call("POST", `/desk/api/tenders/${ref}/decision`, { body: { decline: "stock committed to another contract" } })).status, 200);
  await Promise.all(work);
  const pub = (await call("GET", `/api/tenders/${ref}`)).body;
  assert.equal(pub.state, "declined");
  assert.match(pub.reason, /pricing team chose not to bid.*stock committed/);
});

test("agent traffic: each request that reached the agent, repeats counted on one line", async () => {
  const { call } = setup();
  await call("GET", "/.well-known/agent-card.json");
  await call("GET", "/api/capacity?package=LR2-PKG-41-80", { key: KEY });
  await call("POST", "/a2a", { key: KEY, body: { jsonrpc: "2.0", id: 1, method: "GetTask", params: { id: "tnd_0000000000000000" } } });
  await call("POST", "/a2a", { key: KEY, body: { jsonrpc: "2.0", id: 2, method: "GetTask", params: { id: "tnd_0000000000000000" } } });
  await call("POST", "/a2a", { body: { jsonrpc: "2.0", id: 3, method: "SendMessage", params: { message: { messageId: "m", role: "ROLE_USER", parts: [{ data: { skill: "products" } }] } } } });
  const traffic = (await call("GET", "/desk/api/overview")).body.traffic;
  assert.deepEqual(
    traffic.map((e: any) => [e.via, e.request, e.from, e.count ?? 1]),
    [
      ["A2A", "SendMessage · products", "anyone", 1],
      ["A2A", "GetTask", "Elmbrook Homes", 2],
      ["HTTP", "GET /api/capacity", "Elmbrook Homes", 1],
      ["A2A", "agent card read", "anyone", 1],
    ],
  );
  assert.ok(!JSON.stringify(traffic).includes(KEY));
});

test("a merchant with no order desk: the address is its agent, with a pointer for people", async () => {
  const { call } = setup(false);
  const root = await call("GET", "/");
  assert.equal(root.status, 200);
  assert.match(root.body, /no website here[\s\S]*agent-card\.json/);
  assert.equal((await call("GET", "/desk/api/overview")).status, 404);
  assert.equal((await call("GET", "/.well-known/agent-card.json")).status, 200);
});
