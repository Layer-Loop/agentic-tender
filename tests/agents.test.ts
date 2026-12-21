// mattering_tender (agents/): what its bridge shares with other sites, and with whom.
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error: plain browser modules, without types
import { registerActions, WRITERS, readInvitation, isInvite } from "../agents/bridge/bridge-actions.js";
// @ts-expect-error: plain browser modules, without types
import { registerActions as registerPageActions } from "../agents/site-actions.js";
// @ts-expect-error: plain browser modules, without types
import { checkSchema } from "../agents/runtime/actions.js";
// @ts-expect-error: plain browser modules, without types
import { Mattering } from "../agents/js/mattering.js";

type Action = { name: string; description: string; effect: string; availability?: string; callerOrigins?: string[]; confirmsInWindow?: boolean; inputSchema: unknown; execute: (args: unknown, context?: unknown) => unknown };

function collect(register: (actions: { register: (a: Action) => void }) => void): Map<string, Action> {
  const found = new Map<string, Action>();
  register({ register: (a) => found.set(a.name, a) });
  return found;
}

const INVITE = "inv_ddcdfaffb12f936e79e82514_c3d76704088787d0b17a634201ba5e8c";

test("the bridge shares two reads with every site, and the windows only with listed sites", () => {
  const actions = collect(registerActions);
  assert.deepEqual([...actions.keys()], ["how_tenders_work", "read_invitation", "start_tender", "join_tender"]);
  for (const name of ["how_tenders_work", "read_invitation"]) {
    const a = actions.get(name)!;
    assert.equal(a.effect, "read");
    assert.deepEqual(a.callerOrigins, ["*"]);
  }
  assert.ok(WRITERS.length > 0);
  for (const origin of WRITERS) assert.match(origin, /^https:\/\/[a-z0-9.-]+$/, `${origin} is an exact https origin`);
  for (const name of ["start_tender", "join_tender"]) {
    const a = actions.get(name)!;
    assert.equal(a.effect, "irreversible");
    assert.equal(a.availability, "bridge");
    assert.equal(a.confirmsInWindow, true);
    assert.deepEqual(a.callerOrigins, WRITERS);
  }
  for (const a of actions.values()) checkSchema(a.inputSchema);
});

test("no action takes a reserve, limit, bid or token from the chat", () => {
  const actions = collect(registerActions);
  const walk = (schema: unknown, path: string): string[] => {
    if (!schema || typeof schema !== "object") return [];
    const s = schema as { properties?: Record<string, unknown> };
    return Object.entries(s.properties ?? {}).flatMap(([k, v]) => [`${path}.${k}`, ...walk(v, `${path}.${k}`)]);
  };
  for (const a of actions.values()) {
    for (const field of walk(a.inputSchema, a.name)) assert.doesNotMatch(field, /reserve|limit|\.bid$|token/i, field);
  }
});

test("the page's own assistant reads the same two things, and opens no window", () => {
  const page = collect(registerPageActions);
  const bridge = collect(registerActions);
  assert.deepEqual([...page.keys()], ["how_tenders_work", "read_invitation"]);
  for (const [name, a] of page) {
    assert.equal(a.effect, "read");
    assert.equal(a.description, bridge.get(name)!.description);
    checkSchema(a.inputSchema);
  }
});

test("read_invitation previews with the invitation alone, and refuses anything else", async () => {
  assert.equal(isInvite(INVITE), true);
  assert.equal(isInvite("tok_abc12345678"), false);
  assert.deepEqual(await readInvitation("tok_abc12345678"), { ok: false, reason: "That is not an invitation: one starts inv_." });

  const sent: unknown[] = [];
  const original = Mattering.call;
  Mattering.call = async (tool: string, args: unknown) => {
    sent.push([tool, args]);
    return { organiser: "Ashcombe Homes", terms: { item: "Roof tiles", unit: "GBP", minBid: 10000, maxBid: 80000, rule: "lowest-bid", reserveVisibility: "private", reserve: 60000, delivery: "To site by 1 March" } };
  };
  try {
    const r = await readInvitation(INVITE);
    assert.deepEqual(sent, [["join_auction", { invite: INVITE }]]);
    assert.equal(r.organiser, "Ashcombe Homes");
    assert.equal(r.winner, "the lowest bid");
    assert.equal(r.joined, false);
    assert.doesNotMatch(JSON.stringify(r), /60000/, "a private reserve's amount never comes back");
  } finally {
    Mattering.call = original;
  }
});
