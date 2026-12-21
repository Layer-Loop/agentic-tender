import assert from "node:assert/strict";
import { test } from "node:test";
import { BRANNOCK_VALE, BuyerDesk, HALDEN, LARKFIELD_RISE_2, SORREL, buyerServer, hashKey, merchantApp, termSheet, type BidderStatus, type TenderTerms, type Venue } from "../packages/tender/src/index.ts";
import type { McpCaller } from "../packages/tender/src/mattering-mcp.ts";

const ELMBROOK = "https://elmbrook.demo.mattering.ai";
const BUYER = { name: "Elmbrook Homes", head: { name: "Nadia, head of procurement", approvalLimit: 300_000 }, approver: "commercial director" };

/** Mattering, faked for a bidder: every bid is accepted, and the result waits for release. */
function bidderVenue(release: Promise<void>, bids: Map<string, number>, name: string): Venue {
  const terms: TenderTerms = { item: "x", unit: "GBP", minBid: 250_000, maxBid: 400_000, rule: "lowest-bid", sheet: termSheet(LARKFIELD_RISE_2) as NonNullable<TenderTerms["sheet"]> };
  return {
    preview: async () => ({ organiser: "Elmbrook Homes", terms }),
    join: async () => "tok_x",
    waitForBidding: async () => "open",
    bid: async (_t, amount) => void bids.set(name, amount),
    next: async (): Promise<BidderStatus> => {
      await release;
      const [winner, amount] = [...bids].sort((a, b) => a[1] - b[1])[0]!;
      return { state: "finished", winner: { name: winner, amount }, yourBid: bids.get(name)! };
    },
  };
}

function setup() {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const work: Promise<unknown>[] = [];
  const bids = new Map<string, number>();
  const merchants = [
    { id: "halden", rules: HALDEN, origin: "https://halden.demo.mattering.ai", key: "halden_test_key_0001" },
    { id: "brannock", rules: BRANNOCK_VALE, origin: "https://brannock.demo.mattering.ai", key: "brannock_test_key_0001" },
    { id: "sorrel", rules: SORREL, origin: "https://sorrel.demo.mattering.ai", key: "sorrel_test_key_0001" },
  ].map((m) => {
    const app = merchantApp({ rules: m.rules, description: `${m.rules.name} (test).`, packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], orderDesk: m.id === "halden" }, { SITE_ORIGIN: m.origin, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(m.key)}`, TRY_BELOW_FLOOR: "false" }, { runLater: (w) => void work.push(w) });
    (app.desk as unknown as { options: { venue: unknown } }).options.venue = async () => ({ venue: bidderVenue(released, bids, m.rules.name), close: async () => {} });
    return { ...m, app };
  });
  // Every request the buyer's system sends, routed to the merchant's server by origin.
  const sent: { origin: string; auth: string | null; body: string }[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    sent.push({ origin: new URL(request.url).origin, auth: request.headers.get("authorization"), body: await request.clone().text() });
    const m = merchants.find((x) => request.url.startsWith(x.origin))!;
    return (await m.app.fetch(request)) ?? new Response("not found", { status: 404 });
  }) as typeof fetch;
  // Mattering, faked for the organiser: records start_auction, finishes once released.
  const started: Record<string, unknown>[] = [];
  const connect = async (): Promise<McpCaller> => ({
    async call(tool: string, args: Record<string, unknown>) {
      if (tool === "start_auction") {
        started.push(args);
        return { auctionId: "auc_1", token: "tok_org", invites: (Array.from({ length: args.bidders as number }, (_, i) => `inv_code_${i}`)) } as never;
      }
      if (tool === "wait_for_next_round") {
        if (bids.size < 2) return { state: "bidding open" } as never;
        await released;
        const all = [...bids].map(([name, amount]) => ({ name, amount }));
        const winner = [...all].sort((a, b) => a.amount - b.amount)[0]!;
        return { state: "finished", result: { winner, bids: all }, receipt: { negotiationId: "auc_1", rounds: [{ round: 1, evidence: "https://log.example/e/1", openedAtDrandRound: 42 }] }, agreement: { hash: "sha256:abc", signedBy: "Mattering Cloud (demonstration)", agreedAt: new Date().toISOString() } } as never;
      }
      throw new Error(`unexpected ${tool}`);
    },
    close: async () => {},
  });
  const desk = new BuyerDesk({ buyer: BUYER, pkg: LARKFIELD_RISE_2, suppliers: merchants.map((m) => ({ id: m.id, origin: m.origin, key: m.key })), fetchFn, connect, runLater: (w) => void work.push(w), pollMs: 5 });
  const api = buyerServer(desk, { origin: ELMBROOK, access: "open" });
  const call = async (method: string, path: string, init: { origin?: string; body?: unknown; type?: string } = {}) => {
    const r = (await api(new Request(`${ELMBROOK}${path}`, { method, headers: { "content-type": init.type ?? "application/json", ...(init.origin ? { origin: init.origin } : {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) })))!;
    return { status: r.status, cors: r.headers.get("access-control-allow-origin"), body: (await r.json()) as any };
  };
  return { desk, call, release, work, sent, started, merchants };
}

test("capacity: each supplier's agent is asked over A2A; only those that can supply it all will be invited", async () => {
  const { call, sent } = setup();
  const before = (await call("GET", "/procurement/api/overview")).body;
  assert.equal(before.ready.ok, false);
  assert.match(before.ready.missing.join("; "), /check capacity/);
  const r = await call("GET", "/procurement/api/capacity");
  assert.equal(r.status, 200);
  const o = (await call("GET", "/procurement/api/overview")).body;
  const by = Object.fromEntries(o.suppliers.map((s: any) => [s.id, s]));
  assert.equal(by.halden.card.name, "Halden Builders Merchants");
  assert.equal(by.halden.capacity.canSupplyWholePackage, true);
  assert.equal(by.brannock.capacity.canSupplyWholePackage, true);
  assert.equal(by.sorrel.capacity.canSupplyWholePackage, false);
  assert.ok(by.sorrel.capacity.missing.length > 0);
  assert.deepEqual(o.ready.invite.sort(), ["Brannock & Vale", "Halden Builders Merchants"]);
  // Each merchant got the key it issued to Elmbrook, and no other.
  for (const m of ["halden", "brannock", "sorrel"]) {
    const mine = sent.filter((x) => x.origin.includes(m) && x.auth);
    assert.ok(mine.length > 0);
    assert.ok(mine.every((x) => x.auth === `Bearer ${m}_test_key_0001`));
  }
  assert.ok(o.traffic.some((t: any) => t.via === "A2A" && t.request === "SendMessage · capacity" && t.to === "Sorrel Timber Distribution"));
  // The page's view never carries a key.
  assert.doesNotMatch(JSON.stringify(o), /_test_key_/);
});

test("the ceiling: set by the head of procurement, approved above her limit by the commercial director, never seen by the assistant", async () => {
  const { call } = setup();
  assert.equal((await call("POST", "/procurement/api/ceiling", { body: { amount: 500_000 } })).status, 400);
  assert.equal((await call("POST", "/procurement/api/ceiling", { body: { amount: 340_000.5 } })).status, 400);
  assert.equal((await call("POST", "/procurement/api/ceiling/decision", { body: { approve: true } })).status, 409);
  const within = (await call("POST", "/procurement/api/ceiling", { body: { amount: 290_000 } })).body;
  assert.equal(within.status, "approved");
  assert.match(within.decidedBy, /within her own approval limit/);
  const above = (await call("POST", "/procurement/api/ceiling", { body: { amount: 340_000 } })).body;
  assert.equal(above.status, "awaiting approval");
  assert.match((await call("GET", "/procurement/api/overview")).body.ready.missing.join("; "), /commercial director approves/);
  const refused = (await call("POST", "/procurement/api/ceiling/decision", { body: { approve: false, reason: "Too high for phase 2" } })).body;
  assert.equal(refused.status, "refused");
  assert.equal(refused.reason, "Too high for phase 2");
  await call("POST", "/procurement/api/ceiling", { body: { amount: 340_000 } });
  const approved = (await call("POST", "/procurement/api/ceiling/decision", { body: { approve: true } })).body;
  assert.equal(approved.status, "approved");
  assert.equal(approved.decidedBy, "the commercial director");
  const assistant = (await call("GET", "/procurement/api/assistant")).body;
  assert.equal(assistant.ceiling.status, "approved");
  assert.doesNotMatch(JSON.stringify(assistant), /340,?000/);
});

test("the API is for Elmbrook's own page: same origin, JSON only, no CORS", async () => {
  const { call } = setup();
  const foreign = await call("GET", "/procurement/api/overview", { origin: "https://elsewhere.example" });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.cors, null);
  assert.equal((await call("POST", "/procurement/api/ceiling", { body: { amount: 290_000 }, type: "text/plain" })).status, 415);
  assert.equal((await call("GET", "/procurement/api/overview", { origin: ELMBROOK })).status, 200);
  const locked = buyerServer(setup().desk, { origin: ELMBROOK, access: { keyHash: hashKey("procurement_key") } });
  assert.equal((await locked(new Request(`${ELMBROOK}/procurement/api/overview`)))!.status, 401);
  assert.equal((await locked(new Request(`${ELMBROOK}/procurement/api/overview`, { headers: { authorization: "Bearer procurement_key" } })))!.status, 200);
});

test("the tender: started in Mattering with the approved ceiling as a private reserve, the capable suppliers invited over A2A, the result read back", async () => {
  const { call, desk, release, work, started, sent } = setup();
  await call("GET", "/procurement/api/capacity");
  assert.equal((await call("POST", "/procurement/api/tenders", { body: {} })).status, 409);
  await call("POST", "/procurement/api/ceiling", { body: { amount: 340_000 } });
  await call("POST", "/procurement/api/ceiling/decision", { body: { approve: true } });
  assert.equal((await call("POST", "/procurement/api/tenders", { body: { biddingSeconds: 5 } })).status, 409);
  const opened = await call("POST", "/procurement/api/tenders", { body: { biddingSeconds: 60 } });
  assert.equal(opened.status, 202);
  assert.deepEqual(opened.body.invited.sort(), ["Brannock & Vale", "Halden Builders Merchants"]);
  // One approval, one tender: the next one needs its own ceiling.
  assert.equal((await call("POST", "/procurement/api/tenders", { body: {} })).status, 409);

  for (let i = 0; i < 400 && !(desk.overview().tenders[0]!.invited.every((x) => x.taskId)); i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(started.length, 1);
  assert.equal(started[0]!.reserve, 340_000);
  assert.equal(started[0]!.reservePrivate, true);
  assert.equal(started[0]!.bidders, 2);
  assert.equal(started[0]!.rule, "lowest-bid");
  // Sorrel was never invited.
  assert.ok(!sent.some((x) => x.origin.includes("sorrel") && x.body.includes('"tender"')));
  release();
  for (let i = 0; i < 400 && desk.overview().tenders[0]!.state !== "finished"; i++) await new Promise((r) => setTimeout(r, 5));
  await Promise.all(work);
  const t = desk.overview().tenders[0]!;
  assert.equal(t.state, "finished");
  assert.equal(t.result!.bids.length, 2);
  assert.equal(t.result!.saving, 340_000 - t.result!.winner!.amount);
  assert.equal(t.agreement!.hash, "sha256:abc");
  assert.ok(t.invited.every((x) => x.state === "completed"));
  assert.match((await call("GET", "/procurement/api/overview")).body.ready.missing.join("; "), /new ceiling for the next tender/);
  // The invitation codes and the organiser's token never reach the page.
  assert.doesNotMatch(JSON.stringify(desk.overview()), /inv_code_|tok_org/);
});

test("start over: refused while a tender runs; afterwards it clears the answers, the ceiling, past tenders and the traffic", async () => {
  const { call, desk, release, work } = setup();
  await call("GET", "/procurement/api/capacity");
  await call("POST", "/procurement/api/ceiling", { body: { amount: 340_000 } });
  await call("POST", "/procurement/api/ceiling/decision", { body: { approve: true } });
  assert.equal((await call("POST", "/procurement/api/tenders", { body: { biddingSeconds: 60 } })).status, 202);
  const running = await call("POST", "/procurement/api/reset", { body: {} });
  assert.equal(running.status, 409);
  assert.equal(running.body.error, "a tender is running");
  release();
  for (let i = 0; i < 400 && desk.overview().tenders[0]!.state !== "finished"; i++) await new Promise((r) => setTimeout(r, 5));
  await Promise.all(work);
  assert.ok(desk.overview().traffic.length > 0);

  assert.equal((await call("POST", "/procurement/api/reset", { body: {} })).status, 200);
  const o = desk.overview();
  assert.deepEqual(o.tenders, []);
  assert.deepEqual(o.traffic, []);
  assert.equal(o.ceiling, null);
  assert.ok(o.suppliers.every((s) => !s.capacity));
  assert.ok(o.suppliers.every((s) => s.card), "the agent cards already read are kept");
  assert.deepEqual((await call("GET", "/procurement/api/overview")).body.ready.missing, ["check capacity with the approved suppliers' agents", "Nadia sets the ceiling, on the page"]);
});
