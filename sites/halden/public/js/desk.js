// Halden order desk: the pricing and order team's screen. Every figure comes from
// Halden's server (/desk/api), refreshed every two seconds; nothing is worked out here
// but the margins and checks shown while the team types a price.

const API = new URL("../desk/api/", import.meta.url);
const STEP_WORDS = { invitation: "Invitation", declined: "Declined", awaiting: "Waiting for you", priced: "Priced", joined: "Joined", refused: "Test refused", sealed: "Sealed", "best-and-final": "Best and final", result: "Result", error: "Error" };
const STEP_ICONS = { invitation: "↓", declined: "✕", awaiting: "…", priced: "£", joined: "→", refused: "✕", sealed: "■", "best-and-final": "↻", result: "✓", error: "!" };

let overview = null;
let selected = null;
/** Set while the team is typing a price, so the refresh does not redraw the form under them. */
let editing = false;
/** Tenders already on screen: a new one is selected as it arrives. */
const known = new Set();

const pounds = (n) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${n < 0 ? "−" : ""}£${Math.abs(Math.round(n)).toLocaleString("en-GB")}`);
const percent = (n) => `${n < 0 ? "−" : ""}${Math.abs(n * 100).toFixed(1)}%`;
const time = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const date = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/**
 * Replace a container's content only when it changed, so the two-second refresh leaves
 * focus, hover and scrolling alone. Open <details> with a data-key stay open.
 */
function put(container, ...nodes) {
  const next = document.createElement("div");
  next.append(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));
  const bare = (html) => html.replace(/ open=""/g, "");
  if (bare(next.innerHTML) === bare(container.innerHTML)) return;
  const open = new Set([...container.querySelectorAll("details[open][data-key]")].map((d) => d.dataset.key));
  container.replaceChildren(...next.childNodes);
  for (const d of container.querySelectorAll("details[data-key]")) if (open.has(d.dataset.key)) d.open = true;
}

async function api(path, body) {
  const response = await fetch(new URL(path, API), body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Halden's server answered ${response.status}`);
  return data;
}

/** A tender's state as a tag: on the dark banner, or on a white card. */
function stateTag(state, dark = false) {
  const [cls, darkCls, words] = {
    won: ["yellow", "yellow", "✓ Won"],
    "awaiting pricing": ["alert", "yellow", "● Waiting for you"],
    bidding: ["navy", "mid", "■ Bid sealed"],
    pricing: ["", "mid", "Pricing"],
    lost: ["", "mid", "Not won"],
    "no winner": ["", "mid", "No winner"],
    declined: ["", "mid", "Declined"],
    ended: ["", "mid", "Ended"],
    error: ["red", "red", "Error"],
  }[state] ?? ["", "mid", state];
  return el("span", { class: `tag ${dark ? darkCls : cls}` }, words);
}

// ---- The tender list ----

function renderList() {
  const list = document.querySelector("#tender-list");
  if (!overview.tenders.length) {
    put(list, el("li", { class: "list-empty" }, "No invitations yet."));
    return;
  }
  put(
    list,
    ...overview.tenders.map((t) =>
      el(
        "li",
        {},
        el(
          "button",
          { type: "button", class: `tender-item${t.reference === selected ? " selected" : ""}`, "aria-current": t.reference === selected ? "true" : false, "data-ref": t.reference },
          el("span", { class: "tender-item-top" }, el("b", {}, t.customer), stateTag(t.state)),
          el("span", { class: "tender-item-sub num" }, `${t.packageId ?? "package not yet read"} · ${time(t.receivedAt)}`),
        ),
      ),
    ),
  );
}

function select(reference) {
  selected = reference;
  editing = false;
  renderList();
  renderDetail();
}

// ---- One tender ----

function workingTable(working, bid) {
  const rows = [
    ["List value of the package", working.list],
    ["After the customer's trade discount", working.afterDiscount],
    ["Volume discount", -working.volumeDiscount],
    ["Delivery charged", working.deliveryCharge],
  ];
  return el(
    "table",
    { class: "working" },
    el("tbody", {}, ...rows.map(([k, v]) => el("tr", {}, el("th", { scope: "row" }, k), el("td", {}, pounds(v)))), el("tr", { class: "subtotal" }, el("th", { scope: "row" }, "Our cost: goods, delivery, finance"), el("td", {}, pounds(working.cost))), bid ? el("tr", {}, el("th", { scope: "row" }, "Margin at the bid"), el("td", {}, percent((bid - working.cost) / bid))) : null),
  );
}

function banner(t) {
  const w = t.result?.winner;
  const muted = ["lost", "no winner", "declined", "ended", "error"].includes(t.state);
  const sub = t.result ? (w ? (t.state === "won" ? "" : `Won by ${w.name} at ${pounds(w.amount)}`) : "No bid was within the customer's limit") : t.state === "bidding" ? "Nobody can read it until the bids open together" : "";
  return el(
    "section",
    { class: `hero${muted ? " muted" : ""}` },
    el("div", { class: "hero-name" }, el("div", { class: "hero-top" }, stateTag(t.state, true), el("span", { class: "hint num" }, `${t.reference} · received ${time(t.receivedAt)}`)), el("h1", { class: "cap" }, `${t.customer} · ${t.packageId ?? "package not yet read"}`)),
    t.bid !== undefined ? el("div", { class: "hero-figure" }, el("div", { class: "lbl" }, t.state === "bidding" || t.result ? "Our sealed bid" : "Our bid"), el("b", { class: "num" }, pounds(t.bid)), sub ? el("span", { class: "sub" }, sub) : null) : null,
  );
}

/** Our price on one line from our cost to the list value, with the floor and the bid. */
function ladder(t) {
  const w = t.engine.working;
  const span = Math.max(1, w.list - w.cost);
  const lo = Math.min(w.cost, t.floor ?? w.cost) - span * 0.06;
  const hi = Math.max(w.list, t.bid) + span * 0.065;
  const at = (n) => ((n - lo) / (hi - lo)) * 100;
  const marks = [
    ["Our cost", w.cost, "bottom", false],
    ["Floor", t.floor, "top", true],
    ["Our bid", t.bid, "bottom", true],
    ["After trade discount", w.afterDiscount, "top", false],
    ["List value", w.list, "bottom", false],
  ].filter(([, v]) => typeof v === "number");
  const edge = (p) => (p < 8 ? " left" : p > 92 ? " right" : "");
  return el(
    "div",
    { class: "ladder", role: "img", "aria-label": `Price ladder: ${marks.map(([k, v]) => `${k.toLowerCase()} ${pounds(v)}`).join(", ")}` },
    el("div", { class: "ladder-rail" }),
    typeof t.floor === "number" ? el("div", { class: "ladder-seg margin-floor", style: `left: ${at(w.cost).toFixed(2)}%; width: ${Math.max(0, at(t.floor) - at(w.cost)).toFixed(2)}%` }) : null,
    typeof t.floor === "number" ? el("div", { class: "ladder-seg margin-bid", style: `left: ${at(t.floor).toFixed(2)}%; width: ${Math.max(0, at(t.bid) - at(t.floor)).toFixed(2)}%` }) : null,
    ...marks.flatMap(([k, v, row, strong]) => {
      const p = at(v);
      return [
        el("div", { class: `ladder-mark${strong ? " strong" : ""}`, style: `left: ${p.toFixed(2)}%` }),
        el("div", { class: `ladder-label ${row}${strong ? " strong" : ""}${edge(p)}`, style: `left: ${p.toFixed(2)}%` }, el("b", { class: "num" }, pounds(v)), el("span", {}, k)),
      ];
    }),
  );
}

function priceCard(t) {
  if (t.bid === undefined) return null;
  const by = t.pricedBy ?? "the pricing engine";
  const differs = t.engine && by !== "the pricing engine" && (t.engine.bid !== t.bid || t.engine.floor !== t.floor);
  return el(
    "section",
    { class: "card section" },
    el(
      "div",
      { class: "section-head" },
      el("h2", { class: "cap" }, "Our price"),
      el("span", { class: "tag" }, `Set by ${by}`),
      el("span", { class: "tag navy" }, "🔒 Floor is internal"),
    ),
    el("p", { class: "hint", style: "margin: -10px 0 14px" }, "Elmbrook and the other merchants never see the floor; they see Halden's bid only when the bids open together."),
    t.engine?.working ? ladder(t) : el("p", {}, `Bid ${pounds(t.bid)} · floor ${pounds(t.floor)}`),
    el(
      "div",
      { class: "price-foot" },
      t.engine?.working ? el("span", {}, "Margin at the bid ", el("b", { class: "num" }, percent((t.bid - t.engine.working.cost) / t.bid))) : null,
      differs ? el("span", { class: "hint" }, `The engine suggested ${pounds(t.engine.bid)}, floor ${pounds(t.engine.floor)}`) : null,
      t.engine?.working ? el("details", { "data-key": `working-${t.reference}` }, el("summary", {}, "The pricing engine's working"), workingTable(t.engine.working, t.bid)) : null,
    ),
  );
}

/** A short line under each step; the full sentence is in the log below. */
function shortNote(t, a) {
  const d = a.data ?? {};
  switch (a.kind) {
    case "invitation":
      return `From ${t.customer}`;
    case "declined":
      return "No bid";
    case "awaiting":
      return "For the pricing team";
    case "priced":
      return typeof d.bid === "number" ? `${pounds(d.bid)}, above floor` : "Bid set";
    case "joined":
      return "Floor as the limit";
    case "refused":
      return "Below floor, as it should";
    case "sealed":
      return "Unreadable until opening";
    case "best-and-final":
      return typeof d.amount === "number" ? `Down to ${pounds(d.amount)}` : "Our bid stands";
    case "result":
      return t.state === "won" ? `At ${pounds(t.bid)}` : t.state === "lost" ? "Not won" : t.state === "no winner" ? "No winner" : "Ended";
    default:
      return "See the log";
  }
}

function trailCard(t) {
  if (!t.activity.length) return null;
  const tone = (a) => (a.kind === "result" && t.state === "won" ? "final" : a.kind === "error" || a.kind === "declined" ? "bad" : a.kind === "refused" ? "bad" : a.kind === "result" || a.kind === "awaiting" ? "quiet" : "");
  return el(
    "section",
    { class: "card section" },
    el("div", { class: "section-head" }, el("h2", { class: "cap" }, "What our agent did")),
    el(
      "ol",
      { class: "trail" },
      ...t.activity.map((a) =>
        el(
          "li",
          { class: tone(a) },
          el("div", { class: "trail-icon", "aria-hidden": "true" }, el("span", {}, a.kind === "result" && t.state !== "won" ? "–" : STEP_ICONS[a.kind] ?? "·")),
          el("b", {}, a.kind === "result" && t.state === "won" ? "Won" : STEP_WORDS[a.kind] ?? a.kind),
          el("time", { datetime: a.at }, time(a.at)),
          el("small", {}, shortNote(t, a)),
        ),
      ),
    ),
    el("details", { class: "full-log", "data-key": `log-${t.reference}` }, el("summary", {}, "Each step in full"), el("ol", {}, ...t.activity.map((a) => el("li", {}, el("time", { datetime: a.at }, time(a.at)), el("b", {}, STEP_WORDS[a.kind] ?? a.kind), el("span", {}, a.text))))),
  );
}

function orderCard(t) {
  const o = t.order;
  if (!o) return null;
  const values = new Set(o.callOffs.map((c) => c.value));
  const split = values.size === 1 ? `${o.callOffs.length} × ${pounds(o.callOffs[0].value)}` : `${o.callOffs.length} call-offs, ${pounds(o.value)} in all`;
  return el(
    "section",
    { class: "card section order" },
    el("div", { class: "section-head" }, el("h2", { class: "cap" }, `Order · call-offs for ${o.customer}`), el("span", { class: "hint num" }, `Account ${o.account ?? "—"}`)),
    el("p", { class: "hint" }, `${o.packageId}, ${pounds(o.value)}, to ${o.site.address} · ${o.payment} · `, el("b", { class: "num" }, split)),
    el(
      "div",
      { class: "weeks", role: "list" },
      ...o.callOffs.map((c) => el("div", { class: "week", role: "listitem", title: `Week ${c.week}: ${pounds(c.value)}` }, el("b", { class: "num" }, `WK ${c.week}`), el("span", { class: "num" }, day(c.from)), el("small", { class: "num" }, `Plots ${c.plots.join("–")}`))),
    ),
    el(
      "details",
      { "data-key": `weeks-${t.reference}` },
      el("summary", {}, "Each week's date and value"),
      el("table", { class: "plain-table" }, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Week"), el("th", { scope: "col" }, "From"), el("th", { scope: "col" }, "Plots"), el("th", { scope: "col", class: "num" }, "Value"))), el("tbody", {}, ...o.callOffs.map((c) => el("tr", {}, el("td", {}, String(c.week)), el("td", {}, date(c.from)), el("td", {}, c.plots.join(", ")), el("td", { class: "num" }, pounds(c.value)))))),
    ),
    el("details", { "data-key": `plot-${t.reference}` }, el("summary", {}, "Each plot's call-off, line by line"), el("table", { class: "plain-table" }, el("tbody", {}, ...o.perPlot.map((l) => el("tr", {}, el("td", { class: "num" }, l.sku ?? "—"), el("td", {}, l.line), el("td", { class: "num" }, `${Number(l.quantity.toFixed(2))} ${l.unit}`)))))),
  );
}

function pricingForm(t) {
  const a = t.awaiting;
  const cost = a.working.cost;
  const floor = el("input", { type: "number", id: "floor", inputmode: "numeric", step: "100", min: a.minBid, max: a.maxBid, value: a.floor, required: true, "aria-describedby": "floor-help" });
  const bid = el("input", { type: "number", id: "bid", inputmode: "numeric", step: "100", min: a.minBid, max: a.maxBid, value: a.bid, required: true, "aria-describedby": "bid-help" });
  const atBid = el("b", { class: "num" });
  const atFloor = el("b", { class: "num" });
  const scale = el("div", { class: "scale", role: "img" });
  const labels = el("div", { class: "scale-labels num", "aria-hidden": "true" });
  const problems = el("ul", { class: "problems", role: "status" });
  const reason = el("input", { type: "text", id: "decline-reason", maxlength: "200", placeholder: "Reason, for the record (optional)", "aria-label": "Reason for not bidding (optional)" });
  const error = el("p", { class: "form-error", role: "alert" });
  const left = el("b", {});
  const leftWords = el("span", {}, "left to decide");
  const countdown = el("div", { class: "countdown", "aria-live": "off" }, el("span", { "aria-hidden": "true" }, "⏱"), left, leftWords);
  let over = false;

  const update = () => {
    const f = Number(floor.value);
    const b = Number(bid.value);
    atBid.textContent = b ? percent((b - cost) / b) : "—";
    atFloor.textContent = f ? percent((f - cost) / f) : "—";
    const lo = Math.min(cost, f || cost, b || cost) * 0.9;
    const hi = Math.max(a.working.list, b || 0, f || 0);
    const at = (n) => Math.min(100, Math.max(0, ((n - lo) / (hi - lo)) * 100));
    const seg = (cls, from, to) => el("span", { class: cls, style: `left: ${at(from).toFixed(2)}%; width: ${Math.max(0, at(to) - at(from)).toFixed(2)}%` });
    scale.setAttribute("aria-label", `Our cost ${pounds(cost)}, floor ${pounds(f)} and bid ${pounds(b)} on one scale`);
    scale.replaceChildren(seg("to-cost", lo, cost), f ? seg("to-floor", cost, f) : "", f && b ? seg("to-bid", f, b) : "");
    // Labels close together go on a second line, so they never print over each other.
    const marks = [[cost, "COST", ""], ...(f ? [[f, "FLOOR", ""]] : []), ...(b ? [[b, "BID", "bid"]] : [])].map(([v, words, cls]) => [at(v), words, cls]).sort((x, y) => x[0] - y[0]);
    const ends = [-100, -100, -100];
    labels.replaceChildren(
      ...marks.map(([p, words, cls]) => {
        const free = ends.findIndex((end) => p - end >= 9);
        const row = free >= 0 ? free : ends.indexOf(Math.min(...ends));
        ends[row] = p;
        return el("span", { class: cls, style: `left: ${p.toFixed(2)}%; top: ${row * 14}px` }, words);
      }),
    );
    const list = [];
    if (f && f < cost) list.push(`The floor is below our cost of ${pounds(cost)}.`);
    if (b && f && b < f) list.push("The bid is below the floor: Mattering would refuse it.");
    if (b > a.maxBid) list.push(`The bid is above the tender's highest bid allowed, ${pounds(a.maxBid)}.`);
    if (b && b < a.minBid) list.push(`The bid is below the tender's lowest bid allowed, ${pounds(a.minBid)}.`);
    if (over) list.push("Time is up: our agent no longer waits for this price.");
    problems.replaceChildren(...list.map((p) => el("li", {}, p)));
  };
  const tick = () => {
    const ms = new Date(a.until).getTime() - Date.now();
    over = ms <= 0;
    left.textContent = over ? "Time is up" : `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
    leftWords.hidden = over;
    countdown.classList.toggle("over", over);
    if (over) update();
  };
  for (const i of [floor, bid]) {
    i.addEventListener("input", () => ((editing = true), update()));
    i.addEventListener("focus", () => (editing = true));
  }
  reason.addEventListener("focus", () => (editing = true));
  tick();
  update();
  const timer = setInterval(() => (document.body.contains(left) ? tick() : clearInterval(timer)), 1000);

  const send = async (body, button) => {
    button.disabled = true;
    error.textContent = "";
    try {
      await api(`tenders/${t.reference}/decision`, { ...body, by: "Halden's pricing team" });
      editing = false;
      await refresh();
    } catch (e) {
      error.textContent = e.message;
      button.disabled = false;
    }
  };
  const approve = el("button", { type: "submit", class: "btn go" }, "Approve and bid");
  const decline = el("button", { type: "button", class: "btn", onclick: (e) => send({ decline: reason.value || "no reason given" }, e.currentTarget) }, "Don't bid");

  return el(
    "form",
    { class: "card pricing", "data-ref": t.reference, "aria-labelledby": "pricing-title", onsubmit: (e) => (e.preventDefault(), send({ floor: Number(floor.value), bid: Number(bid.value) }, approve)) },
    el("div", { class: "pricing-head" }, el("div", {}, el("div", { class: "lbl" }, "Price this tender"), el("h1", { class: "cap", id: "pricing-title" }, `${t.customer} · ${a.packageId}`)), countdown),
    el(
      "div",
      { class: "pricing-body" },
      el("label", { class: "field", for: "floor" }, el("span", { class: "field-top" }, el("b", {}, "Floor"), el("span", { class: "num" }, `Engine suggested ${pounds(a.floor)}`)), el("span", { class: "field-box" }, el("b", { "aria-hidden": "true" }, "£"), floor), el("small", { id: "floor-help" }, `Mattering refuses any bid below it, from this or any later round. Never shown to ${t.customer}.`)),
      el("label", { class: "field", for: "bid" }, el("span", { class: "field-top" }, el("b", {}, "Our bid"), el("span", { class: "num" }, `Engine suggested ${pounds(a.bid)}`)), el("span", { class: "field-box" }, el("b", { "aria-hidden": "true" }, "£"), bid), el("small", { id: "bid-help", class: "num" }, `Tender range ${pounds(a.minBid)} to ${pounds(a.maxBid)}, whole pounds.`)),
      el(
        "div",
        { class: "margins" },
        el("div", { class: "margins-top" }, el("span", { class: "lbl" }, "Margin"), el("span", {}, "at the bid ", atBid), el("span", {}, "at the floor ", atFloor), el("span", { class: "cost" }, "Our cost ", el("b", { class: "num" }, pounds(cost)))),
        scale,
        labels,
        problems,
      ),
      el(
        "div",
        { class: "pricing-actions" },
        el("div", { class: "decline" }, reason, decline),
        approve,
        el("details", { "data-key": `form-working-${t.reference}` }, el("summary", {}, "The pricing engine's working"), workingTable(a.working)),
      ),
      error,
    ),
  );
}

function emptyDetail() {
  return el(
    "section",
    { class: "hero empty" },
    el("div", { class: "hero-name" }, el("span", { class: "tag mid" }, "No invitations yet"), el("h1", { class: "cap" }, "Waiting for a customer's tender"), el("p", {}, "When a customer's buying system invites Halden to a sealed tender, our agent prices it from Halden's rules and it appears here as it happens. To set the floor and bid yourself, turn on \"Price the next tender yourself\" first.")),
  );
}

function renderDetail() {
  const target = document.querySelector("#detail");
  const t = overview?.tenders.find((x) => x.reference === selected);
  if (!t) {
    put(target, emptyDetail());
    return;
  }
  // While a tender waits for a price, its form stays as the team left it.
  if (t.awaiting && target.querySelector(`.pricing[data-ref="${t.reference}"]`)) return;
  const parts = [
    t.awaiting ? null : banner(t),
    t.reason ? el("p", { class: t.state === "error" ? "reason" : "reason plain" }, t.reason) : null,
    orderCard(t),
    t.awaiting ? null : priceCard(t),
    trailCard(t),
  ].filter(Boolean);
  if (t.awaiting) {
    // The form keeps its own inputs and timer, so it goes in as a live node, not through put().
    target.replaceChildren(pricingForm(t), el("section", { class: "card aside-note" }, el("span", { class: "tag alert" }, "Best and final"), el("span", {}, `If ${t.customer} asks for a best-and-final round, our agent lowers the bid part of the way toward your floor, never below it.`)), ...parts);
    return;
  }
  put(target, ...parts);
}

// ---- Traffic and the agent's addresses ----

/** Group the requests that reached our agent into a few plain kinds, counted. */
function trafficKind(e) {
  const bad = /^(refused|error|failed)/.test(e.outcome) || /^[45]\d\d$/.test(e.outcome);
  if (e.request === "agent card read") return { key: "card", via: e.via, words: "Agent card read", tone: "read", bad };
  if (bad) return { key: `bad-${e.via}`, via: e.via, words: e.via === "HTTP" ? "Refused API calls" : "Refused requests", tone: "bad", bad };
  if (/· capacity/.test(e.request)) return { key: "capacity", via: e.via, words: "Capacity asked", tone: "", bad };
  if (/· products/.test(e.request)) return { key: "products", via: e.via, words: "Stock asked", tone: "", bad };
  if (/· tender/.test(e.request)) return { key: "tender", via: e.via, words: "Tender invitation", tone: "tender", bad };
  if (/^GetTask/.test(e.request)) return { key: "task", via: e.via, words: "Task checked (GetTask)", tone: "", bad };
  if (e.via === "MCP") return { key: `mcp-${e.request}`, via: "MCP", words: e.request.replace(/^tool · /, "Tool: "), tone: "", bad };
  return { key: `${e.via}-${e.request}`, via: e.via, words: e.request, tone: "", bad };
}

function renderTraffic() {
  const box = document.querySelector("#traffic");
  if (!overview.traffic.length) {
    put(box, el("p", { class: "traffic-empty" }, "Nothing yet. A customer's agent starts by reading our agent card."));
    return;
  }
  const groups = new Map();
  for (const e of overview.traffic) {
    const k = trafficKind(e);
    const g = groups.get(k.key) ?? { ...k, n: 0, from: new Set(), outcomes: new Set() };
    g.n += e.count ?? 1;
    g.from.add(e.from === "anyone" ? "Anyone" : e.from);
    if (k.bad) g.outcomes.add(e.outcome.replace(/^refused: /, "").slice(0, 60));
    groups.set(k.key, g);
  }
  const rows = [...groups.values()].sort((a, b) => b.n - a.n);
  const top = Math.max(...rows.map((r) => r.n));
  put(
    box,
    el(
      "div",
      { class: "counts" },
      ...rows.map((r) =>
        el(
          "div",
          { class: `count-row ${r.tone}` },
          el("div", { class: "count-top" }, el("span", { class: "tag" }, r.via), el("span", {}, r.words), el("b", { class: "num" }, String(r.n))),
          el("div", { class: "count-bar", "aria-hidden": "true" }, el("span", { style: `width: ${Math.max(2, (r.n / top) * 100).toFixed(1)}%` })),
          el("small", {}, [...r.from].slice(0, 2).join(", ") + (r.outcomes.size ? ` · ${[...r.outcomes].slice(0, 2).join("; ")}` : "")),
        ),
      ),
    ),
    el(
      "details",
      { "data-key": "full-log" },
      el("summary", {}, "Full log, newest first"),
      el("ol", { class: "log" }, ...overview.traffic.map((e) => el("li", { class: trafficKind(e).bad ? "bad" : "" }, el("b", {}, `${e.via} · ${e.request}${e.count ? ` ×${e.count}` : ""}`), el("small", { class: "num" }, `${time(e.at)} · ${e.from} · ${e.outcome}`)))),
    ),
  );
}

function renderAgent() {
  const box = document.querySelector("#agent-addresses");
  if (box.childElementCount) return;
  const a = overview.agent;
  const short = (u) => {
    try {
      return new URL(u).pathname;
    } catch {
      return u;
    }
  };
  box.append(
    ...[
      ["Card", a.card, true],
      ["A2A", a.a2a, false],
      ["MCP", a.mcp, false],
    ].map(([k, v, link]) => el("div", { class: "endpoint" }, el("span", { class: "tag" }, k), link ? el("a", { href: v, target: "_blank", rel: "noopener", title: v }, short(v)) : el("code", { title: v }, v))),
  );
}

// ---- The switch and the list's clicks ----

document.querySelector("#tender-list").addEventListener("click", (e) => {
  const item = e.target.closest("button[data-ref]");
  if (item) select(item.dataset.ref);
});

const toggle = document.querySelector("#price-yourself");
toggle.addEventListener("change", async () => {
  toggle.disabled = true;
  try {
    const r = await api("settings", { priceNextYourself: toggle.checked });
    overview.settings = r.settings;
  } catch (e) {
    toggle.checked = !toggle.checked;
    alert(e.message);
  } finally {
    toggle.disabled = false;
    renderSwitch();
  }
});

function renderSwitch() {
  if (!toggle.disabled) toggle.checked = overview.settings.priceNextYourself;
  document.querySelector("#price-yourself-note").hidden = !overview.settings.priceNextYourself;
}

// ---- Refresh ----

async function refresh() {
  try {
    overview = await api("overview");
  } catch (e) {
    document.querySelector("#detail").replaceChildren(el("p", { class: "reason" }, `The order desk could not load: ${e.message}`));
    return;
  }
  // Follow the newest tender unless the team picked another; jump to one waiting for them.
  const fresh = overview.tenders.find((t) => !known.has(t.reference));
  if (fresh && known.size && !editing) selected = fresh.reference;
  for (const t of overview.tenders) known.add(t.reference);
  const waiting = overview.tenders.find((t) => t.awaiting);
  if (waiting && !editing) selected = waiting.reference;
  if (!selected || !overview.tenders.some((t) => t.reference === selected)) selected = overview.tenders[0]?.reference ?? null;
  renderSwitch();
  renderList();
  renderDetail();
  renderTraffic();
  renderAgent();
}

await refresh();
setInterval(refresh, 2000);
