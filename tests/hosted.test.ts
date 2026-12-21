/**
 * The hosted version's storage: what a site keeps when its Durable Object restarts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BuyerDesk, LARKFIELD_RISE_2, durableStore, type TenderRecord } from "../packages/tender/src/index.ts";

/** A Durable Object's storage, faked: values are copied in and out, as they are serialised there. */
function fakeStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
    put: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    list: async <T>({ prefix }: { prefix: string }) => new Map([...data].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T])),
  };
}

const record = (reference: string, receivedAt: string): TenderRecord => ({ reference, customer: "Elmbrook Homes", receivedAt, state: "bidding", activity: [], invite: "inv_secret" });

test("a merchant's desk keeps its tenders, settings and traffic across a restart", async () => {
  const storage = fakeStorage();
  const first = await durableStore(storage);
  await first.put(record("tnd_1", "2026-12-21T10:00:00Z"));
  await first.put(record("tnd_2", "2026-12-21T11:00:00Z"));
  await first.putSettings({ priceNextYourself: true });
  for (const at of ["10:00", "10:01", "10:02"]) await first.log({ at: `2026-12-21T${at}:00Z`, via: "A2A", from: "Elmbrook Homes", request: "GetTask", outcome: "working" });
  await first.log({ at: "2026-12-21T10:03:00Z", via: "MCP", from: "someone", request: "products", outcome: "answered" });

  const again = await durableStore(storage);
  assert.deepEqual((await again.list(10)).map((r) => r.reference), ["tnd_2", "tnd_1"]);
  assert.equal((await again.get("tnd_1"))?.invite, "inv_secret");
  assert.deepEqual(await again.settings(), { priceNextYourself: true });
  const traffic = await again.traffic(10);
  assert.deepEqual(traffic.map((e) => [e.request, e.count ?? 1]), [["products", 1], ["GetTask", 3]]);
  // Repeats keep merging after the restart.
  await again.log({ at: "2026-12-21T10:04:00Z", via: "MCP", from: "someone", request: "products", outcome: "answered" });
  assert.equal((await (await durableStore(storage)).traffic(1))[0]?.count, 2);
});

test("Elmbrook's desk comes back from storage; a tender cut off mid-run is marked, not followed blind", async () => {
  const make = () => new BuyerDesk({ buyer: { name: "Elmbrook Homes", head: { name: "Nadia", approvalLimit: 300_000 }, approver: "commercial director" }, pkg: LARKFIELD_RISE_2, suppliers: [{ id: "halden", origin: "https://halden.example", key: "k" }] });
  const before = make();
  await before.setCeiling(340_000);
  await before.decideCeiling({ approve: true });
  const snap = before.snapshot();
  snap.tenders.push({ id: "tdr_1", state: "open" } as never);
  // Stored as JSON, as a Durable Object stores it: and no key in it.
  const stored = JSON.parse(JSON.stringify(snap));
  assert.ok(!JSON.stringify(stored).includes('"key"'));

  const after = make();
  after.restore(stored);
  const view = await after.overview();
  assert.equal(view.ceiling?.amount, 340_000);
  assert.equal(view.ceiling?.status, "approved");
  assert.equal(view.tenders[0]?.state, "error");
  assert.match(view.tenders[0]?.error ?? "", /restarted/);
});
