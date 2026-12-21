// Halden order desk: the pricing and order team's screen. Every figure comes from
// Halden's server (/desk/api), refreshed every two seconds; nothing is worked out here
// but the margins shown while the team types a price.

const API = new URL("../desk/api/", import.meta.url);
const STATE_WORDS = { pricing: "Pricing", "awaiting pricing": "Waiting for you", declined: "Declined", bidding: "Bid sealed", won: "Won", lost: "Not won", "no winner": "No winner", ended: "Ended", error: "Error" };
const STEP_WORDS = { invitation: "Invitation", declined: "Declined", awaiting: "Priced", priced: "Priced", joined: "Joined", refused: "Refused", sealed: "Sealed", "best-and-final": "Best and final", result: "Result", error: "Error" };

let overview = null;
let selected = null;
/** Set while the team is typing a price, so the refresh does not redraw the form under them. */
let editing = false;
/** Tenders already on screen: a new one is selected as it arrives. */
const known = new Set();

const pounds = (n) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${n < 0 ? "−" : ""}£${Math.abs(Math.round(n)).toLocaleString("en-GB")}`);
const percent = (n) => `${(n * 100).toFixed(1)}%`;
const time = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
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

async function api(path, body) {
  const response = await fetch(new URL(path, API), body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error ?? `Halden's server answered ${response.status}`);
  return data;
}

// ---- The tender list ----

function renderList() {
  const list = document.querySelector("#tender-list");
  if (!overview.tenders.length) {
    list.replaceChildren(el("li", { class: "empty" }, "No invitations yet."));
    return;
  }
  list.replaceChildren(
    ...overview.tenders.map((t) =>
      el(
        "li",
        {},
        el(
          "button",
          { type: "button", class: `tender-item${t.reference === selected ? " selected" : ""}`, "aria-current": t.reference === selected ? "true" : false, onclick: () => select(t.reference) },
          el("span", { class: "tender-item-top" }, el("strong", {}, t.customer), el("span", { class: `pill ${t.state.replaceAll(" ", "-")}` }, STATE_WORDS[t.state] ?? t.state)),
          el("span", { class: "tender-item-sub" }, `${t.packageId ?? "package not yet read"} · ${time(t.receivedAt)}`),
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
  const cost = working.cost;
  const rows = [
    ["List value of the package", working.list],
    ["After Elmbrook's trade discount", working.afterDiscount],
    ["Volume discount", -working.volumeDiscount],
    ["Delivery charged", working.deliveryCharge],
  ];
  return el(
    "table",
    { class: "working" },
    el("caption", {}, "The pricing engine's working"),
    el("tbody", {}, ...rows.map(([k, v]) => el("tr", {}, el("th", { scope: "row" }, k), el("td", { class: "num" }, pounds(v)))), el("tr", { class: "subtotal" }, el("th", { scope: "row" }, "Our cost: goods, delivery, finance"), el("td", { class: "num" }, pounds(cost))), bid ? el("tr", {}, el("th", { scope: "row" }, "Margin at the bid"), el("td", { class: "num" }, percent((bid - cost) / bid))) : null),
  );
}

function pricingForm(t) {
  const a = t.awaiting;
  const cost = a.working.cost;
  const floor = el("input", { type: "number", id: "floor", inputmode: "numeric", step: "100", min: a.minBid, max: a.maxBid, value: a.floor, required: true });
  const bid = el("input", { type: "number", id: "bid", inputmode: "numeric", step: "100", min: a.minBid, max: a.maxBid, value: a.bid, required: true });
  const check = el("p", { class: "check", role: "status" });
  const reason = el("input", { type: "text", id: "decline-reason", maxlength: "200", placeholder: "Reason, for the record (optional)" });
  const error = el("p", { class: "error", role: "alert" });
  const left = el("span", { class: "countdown" });

  const update = () => {
    const f = Number(floor.value);
    const b = Number(bid.value);
    const notes = [];
    if (f && b) notes.push(`Margin at the bid ${percent((b - cost) / b)}; at the floor ${percent((f - cost) / f)}.`);
    if (f && f < cost) notes.push(`The floor is below our cost of ${pounds(cost)}.`);
    if (b && f && b < f) notes.push("The bid is below the floor: Mattering would refuse it.");
    if (b > a.maxBid) notes.push(`The bid is above the tender's highest bid allowed, ${pounds(a.maxBid)}.`);
    check.textContent = notes.join(" ");
    check.classList.toggle("warn", notes.length > 1 || (f && f < cost) || b < f);
  };
  const tick = () => {
    const ms = new Date(a.until).getTime() - Date.now();
    left.textContent = ms > 0 ? `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")} left to decide` : "Time is up";
  };
  for (const i of [floor, bid]) {
    i.addEventListener("input", () => ((editing = true), update()));
    i.addEventListener("focus", () => (editing = true));
  }
  reason.addEventListener("focus", () => (editing = true));
  update();
  tick();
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
  const approve = el("button", { type: "submit", class: "primary" }, "Approve and bid");
  const decline = el("button", { type: "button", class: "secondary", onclick: (e) => send({ decline: reason.value || "no reason given" }, e.currentTarget) }, "Don't bid");

  return el(
    "form",
    { class: "card pricing-form", "data-ref": t.reference, onsubmit: (e) => (e.preventDefault(), send({ floor: Number(floor.value), bid: Number(bid.value) }, approve)) },
    el("div", { class: "card-head" }, el("h3", {}, "Price this tender"), left),
    el("p", {}, `${t.customer}'s tender for ${a.packageId}. The pricing engine suggests the figures below, from Halden's rules. Change them if you want to, then approve. Mattering will refuse any bid of Halden's below the floor, from this or any later round.`),
    el("div", { class: "fields" }, el("label", { for: "floor" }, "Floor", el("span", { class: "hint" }, `Engine: ${pounds(a.floor)}`), floor), el("label", { for: "bid" }, "Bid", el("span", { class: "hint" }, `Engine: ${pounds(a.bid)}`), bid)),
    el("p", { class: "hint" }, `The tender's range: ${pounds(a.minBid)} to ${pounds(a.maxBid)}, whole pounds.`),
    check,
    el("div", { class: "actions" }, approve, reason, decline),
    error,
    workingTable(a.working),
  );
}

function pricingCard(t) {
  if (t.bid === undefined) return null;
  return el(
    "section",
    { class: "card" },
    el("div", { class: "card-head" }, el("h3", {}, "Our price"), el("span", { class: "hint" }, `Set by ${t.pricedBy ?? "the pricing engine"}`)),
    el("div", { class: "figures" }, el("div", {}, el("span", { class: "label" }, "Bid sealed"), el("strong", {}, pounds(t.bid))), el("div", {}, el("span", { class: "label" }, "Floor"), el("strong", {}, pounds(t.floor))), t.engine && t.pricedBy !== "the pricing engine" ? el("div", {}, el("span", { class: "label" }, "Engine suggested"), el("span", {}, `${pounds(t.engine.bid)}, floor ${pounds(t.engine.floor)}`)) : null),
    el("p", { class: "hint" }, "Internal to Halden. Elmbrook and the other merchants never see the floor; they see Halden's bid only when the bids open together."),
    t.engine?.working ? workingTable(t.engine.working, t.bid) : null,
  );
}

function resultCard(t) {
  if (!t.result) return null;
  const w = t.result.winner;
  return el("section", { class: `card result ${t.state.replaceAll(" ", "-")}` }, el("h3", {}, t.state === "won" ? "Won" : t.state === "no winner" ? "No winner" : "Not won"), el("p", {}, w ? `${w.name} won at ${pounds(w.amount)}. Our bid: ${pounds(t.result.yourBid)}.` : `No bid was within the customer's limit. Our bid: ${pounds(t.result.yourBid)}.`));
}

function orderCard(t) {
  const o = t.order;
  if (!o) return null;
  return el(
    "section",
    { class: "card order" },
    el("div", { class: "card-head" }, el("h3", {}, "Order: call-offs for ", o.customer), el("span", { class: "hint" }, `Account ${o.account ?? "—"}`)),
    el("p", {}, `${o.packageId}, ${pounds(o.value)}, delivered to ${o.site.address}. ${o.payment}.`),
    el("table", {}, el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Week"), el("th", { scope: "col" }, "From"), el("th", { scope: "col" }, "Plots"), el("th", { scope: "col", class: "num" }, "Value"))), el("tbody", {}, ...o.callOffs.map((c) => el("tr", {}, el("td", {}, String(c.week)), el("td", {}, date(c.from)), el("td", {}, c.plots.join(", ")), el("td", { class: "num" }, pounds(c.value)))))),
    el("details", {}, el("summary", {}, "Each plot's call-off, line by line"), el("table", {}, el("tbody", {}, ...o.perPlot.map((l) => el("tr", {}, el("td", { class: "sku" }, l.sku ?? "—"), el("td", {}, l.line), el("td", { class: "num" }, `${Number(l.quantity.toFixed(2))} ${l.unit}`)))))),
  );
}

function renderDetail() {
  const target = document.querySelector("#detail");
  const t = overview?.tenders.find((x) => x.reference === selected);
  if (!t) {
    target.replaceChildren(el("p", { class: "empty" }, "No tender yet. When a customer's tender invites Halden, it appears here as it happens."));
    return;
  }
  // While a tender waits for a price, its form stays as the team left it.
  if (t.awaiting && target.querySelector(`.pricing-form[data-ref="${t.reference}"]`)) return;
  const parts = [
    el("header", { class: "detail-head" }, el("div", {}, el("h2", {}, t.customer, " · ", t.packageId ?? "package not yet read"), el("p", { class: "hint" }, `Received ${time(t.receivedAt)} · ${t.reference}`)), el("span", { class: `pill large ${t.state.replaceAll(" ", "-")}` }, STATE_WORDS[t.state] ?? t.state)),
    t.reason ? el("p", { class: "reason" }, t.reason) : null,
    t.awaiting ? pricingForm(t) : null,
    resultCard(t),
    orderCard(t),
    pricingCard(t),
    el("section", { class: "card" }, el("h3", {}, "What Halden's agent did"), el("ol", { class: "steps" }, ...t.activity.map((a) => el("li", { class: `step ${a.kind}` }, el("time", { datetime: a.at }, time(a.at)), el("span", { class: "step-kind" }, STEP_WORDS[a.kind] ?? a.kind), el("span", {}, a.text))))),
  ];
  target.replaceChildren(...parts.filter(Boolean));
}

// ---- Traffic and the agent's addresses ----

function renderTraffic() {
  const list = document.querySelector("#traffic-list");
  if (!overview.traffic.length) {
    list.replaceChildren(el("li", { class: "empty" }, "Nothing yet."));
    return;
  }
  list.replaceChildren(...overview.traffic.map((e) => el("li", { class: `via-${e.via.toLowerCase()}` }, el("span", { class: "traffic-top" }, el("span", { class: "via" }, e.via), el("span", { class: "traffic-request" }, e.request), e.count ? el("span", { class: "count" }, `×${e.count}`) : null), el("span", { class: "traffic-sub" }, `${time(e.at)} · ${e.from} · ${e.outcome}`))));
}

function renderAgent() {
  const dl = document.querySelector("#agent-addresses");
  if (dl.childElementCount) return;
  const a = overview.agent;
  dl.append(...[["Agent card", a.card], ["A2A", a.a2a], ["MCP", a.mcp]].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, k === "Agent card" ? el("a", { href: v, target: "_blank", rel: "noopener" }, v) : el("code", {}, v))]));
}

// ---- The switch ----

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
    document.querySelector("#detail").replaceChildren(el("p", { class: "error" }, `The order desk could not load: ${e.message}`));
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
