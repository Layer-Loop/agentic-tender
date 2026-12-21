// Elmbrook procurement: the page's own code. ProcurementPage talks to Elmbrook's server;
// the screens below draw what it returns. The assistant's actions (site-actions.js) and its
// confirmation dialog (site.js) call the same page object, so no rule is copied there.

const gbp = (n) => (typeof n === "number" ? `${n < 0 ? "−" : ""}£${Math.abs(n).toLocaleString("en-GB")}` : "—");
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "");
const BIDDING_WINDOWS = [60, 120, 300];

export class ProcurementPage {
  constructor(base = new URL("../", import.meta.url).href) {
    this.base = base;
    /** The last overview read: what the page shows. */
    this.state = null;
    this.listeners = new Set();
  }

  async call(path, body) {
    const response = await fetch(new URL(`procurement/api/${path}`, this.base), body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, reason: data.error ?? `the server answered ${response.status}` };
    return { ok: true, ...(Array.isArray(data) ? { items: data } : data) };
  }

  async refresh() {
    const r = await this.call("overview");
    if (r.ok) {
      this.state = r;
      for (const f of this.listeners) f(r);
    }
    return r;
  }

  // ---- What the assistant may do: read, check capacity, start the tender ----

  /** What the assistant reads: the package, suppliers, the ceiling's status (not its amount), readiness and tenders. */
  async procurementState() {
    const r = await this.call("assistant");
    return r.ok ? { ok: true, ...r } : r;
  }

  async checkCapacity() {
    const r = await this.call("capacity");
    await this.refresh();
    return r.ok ? { ok: true, suppliers: r.items } : r;
  }

  /** The site's own check before the tender starts: what the confirmation dialog shows, or why it cannot start. */
  checkTender(args) {
    const s = this.state;
    if (!s) return { ok: false, reason: "The page has not loaded Elmbrook's data yet. Nothing ran." };
    if (!s.ready.ok) return { ok: false, reason: `Nothing ran. The tender cannot start yet: ${s.ready.missing.join("; ")}.` };
    const seconds = Number(args?.biddingSeconds ?? 60);
    if (!BIDDING_WINDOWS.includes(seconds)) return { ok: false, reason: `Nothing ran. The bidding window is one of ${BIDDING_WINDOWS.join(", ")} seconds.` };
    return {
      ok: true,
      details: {
        Package: `${s.package.title} (${s.package.id})`,
        Delivery: s.package.delivery,
        Payment: s.package.payment,
        "Suppliers invited": s.ready.invite.join(", "),
        Rule: "Lowest bid wins; bids sealed until a public clock opens them together",
        Ceiling: `${gbp(s.ceiling.amount)}, approved by ${s.ceiling.decidedBy}: a private reserve, never shown to the suppliers`,
        "Bidding window": `${seconds} seconds`,
      },
    };
  }

  async startTender(args, by = "Nadia, head of procurement") {
    const check = this.checkTender(args);
    if (!check.ok) return check;
    const r = await this.call("tenders", { biddingSeconds: Number(args?.biddingSeconds ?? 60), by });
    await this.refresh();
    return r;
  }

  // ---- People only: the ceiling ----

  setCeiling(amount) {
    return this.call("ceiling", { amount });
  }

  decideCeiling(approve, reason) {
    return this.call("ceiling/decision", { approve, ...(reason ? { reason } : {}) });
  }

  reset() {
    return this.call("reset", {});
  }
}

export const App = { page: new ProcurementPage() };

// ---- Screens ----
// They only draw the overview the page object read; every rule stays on Elmbrook's server.

const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
};

// Fixed icons, written here: no text from the server goes through innerHTML.
const ICONS = {
  tick: '<svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>',
  lock: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 11V8a4 4 0 018 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  clock: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 9v4l3 2M10 2h4" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  pin: '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.5 7-12a7 7 0 10-14 0c0 5.5 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="10" r="2.5" fill="currentColor"/></svg>',
};
const icon = (name) => {
  const t = document.createElement("template");
  t.innerHTML = ICONS[name];
  return t.content.firstChild;
};

/**
 * Replace a container's content only when it changed, so the two-second refresh leaves
 * focus, hover and scrolling alone. Open <details> stay open.
 */
const put = (container, ...nodes) => {
  const next = document.createElement("div");
  next.append(...nodes.flat().filter((n) => n !== null && n !== undefined && n !== false));
  const bare = (html) => html.replace(/ open=""/g, "");
  if (bare(next.innerHTML) === bare(container.innerHTML)) return;
  const open = new Set([...container.querySelectorAll("details[open][data-key]")].map((d) => d.dataset.key));
  container.replaceChildren(...next.childNodes);
  for (const d of container.querySelectorAll("details[data-key]")) if (open.has(d.dataset.key)) d.open = true;
};

const role = () => document.querySelector("#role")?.value ?? "head";
const say = (where, text, kind = "") => {
  const node = document.querySelector(where);
  if (node) {
    node.textContent = text;
    node.className = `note ${kind}`;
  }
};
const firstName = (who) => String(who ?? "").split(",")[0];
const kGBP = (n) => (n % 1000 === 0 ? `£${n / 1000}k` : gbp(n));
const windowLabel = (seconds) => (seconds < 120 ? `${seconds} s` : `${seconds / 60} min`);
const capitalise = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const RUNNING = ["opening", "inviting", "open"];

/** "Halden Builders Merchants" → "HB"; "Brannock & Vale" → "BV". */
const initialsOf = (name) =>
  String(name)
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w) && !/^(and|of|the)$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
const nameOf = (x) => x.card?.name ?? x.id;
/** A supplier's tile colour, by its place in Elmbrook's list, so it is the same everywhere. */
const face = (s, name, size = "") => {
  const i = Math.max(0, s.suppliers.findIndex((x) => nameOf(x) === name));
  return el("span", { class: `initials c${i % 3} ${size}`, "aria-hidden": "true" }, initialsOf(name));
};

/** What the page is showing: the steps being set up, or the latest tender and its result. */
function view(s) {
  const t = s.tenders[0];
  const capable = s.suppliers.filter((x) => x.capacity?.canSupplyWholePackage);
  const checked = s.suppliers.some((x) => x.capacity);
  // The latest tender takes the page while it runs, and after it until a new ceiling is set.
  const result = Boolean(t && (RUNNING.includes(t.state) || !s.ceiling || s.ceiling.usedBy === t.id));
  return { t, capable, checked, result };
}

/** Page-only state: whether the person asked to set a new ceiling after a tender. */
const ui = { newCeiling: false };

function drawPackage(s) {
  const p = s.package;
  const homes = p.plots.to - p.plots.from + 1;
  const weeks = p.schedule.length;
  const categories = new Set(p.lines.map((l) => l.category)).size;
  const day = (iso, opts) => new Date(iso).toLocaleDateString("en-GB", opts);
  document.querySelector("#package-id").textContent = `${p.id} · BUILD MATERIALS PACKAGE`;
  document.querySelector("#package-title").textContent = `${p.site.name}, plots ${p.plots.from}–${p.plots.to}`;
  put(document.querySelector("#package-place"), icon("pin"), p.site.address);
  put(document.querySelector("#package-short"), el("b", { class: "num" }, homes), " homes · ", el("b", { class: "num" }, weeks), " weeks · ", el("b", { class: "num" }, p.lines.length), " materials");
  put(document.querySelector("#package-stats"), 
    ...[
      [homes, "homes"],
      [weeks, "weeks of call-offs"],
      [p.lines.length, "materials"],
    ].map(([n, label]) => el("div", { class: "stat" }, el("dt", {}, label), el("dd", { class: "num" }, n))),
  );
  const perWeek = p.schedule[0]?.plots.length ?? 2;
  put(document.querySelector("#calloffs"), 
    el("div", { class: "calloff-ends" }, el("span", {}, `Week 1 · ${day(p.schedule[0].from, { day: "numeric", month: "short", year: "numeric" })}`), el("span", {}, `${perWeek} plots a week`), el("span", {}, `Week ${weeks} · ${day(p.schedule[weeks - 1].from, { day: "numeric", month: "short", year: "numeric" })}`)),
    el("div", { class: "calloff-weeks", style: `--weeks: ${weeks}`, role: "img", "aria-label": `${weeks} weekly call-offs, ${perWeek} plots a week` }, ...p.schedule.map((w) => el("span", { title: `Week ${w.week}: plots ${w.plots.join(" and ")}` }))),
  );
  put(document.querySelector("#package-facts"), 
    ...[
      ["Package", p.title],
      ["Site", p.site.address],
      ["Plots", `${p.plots.from} to ${p.plots.to} (${homes} homes)`],
      ["Delivery", p.delivery],
      ["Payment", p.payment],
      ["Price covers", p.priceCovers],
    ].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]),
  );
  document.querySelector("#package-lines-count").textContent = `${p.lines.length} lines in ${categories} categories`;
  const body = document.querySelector("#package-lines tbody");
  if (body.childElementCount !== p.lines.length) {
    body.replaceChildren(...p.lines.map((l) => el("tr", {}, el("td", {}, l.category), el("td", {}, el("strong", {}, l.description), el("span", { class: "sub" }, l.spec)), el("td", { class: "num" }, l.quantity.toLocaleString("en-GB")), el("td", {}, l.unit))));
  }
}

function drawSteps(s, v) {
  const c = s.ceiling;
  const t = v.t;
  let steps;
  if (v.result) {
    const end = RUNNING.includes(t.state)
      ? ["current", "Bids sealed"]
      : t.state === "finished" && t.result?.winner
        ? ["current", "Opened"]
        : t.state === "finished" || t.state === "no winner"
          ? ["attention", "No winner"]
          : ["attention", t.state === "expired" ? "Expired" : "Stopped"];
    steps = [
      ["Suppliers", "done", `${t.invited.length} invited`],
      ["Ceiling", "done", kGBP(t.ceiling)],
      ["Start", "done", time(t.startedAt).slice(0, 5)],
      ["Result", ...end],
    ];
  } else {
    steps = [
      ["Suppliers", ...(!v.checked ? ["todo", "Not asked"] : v.capable.length >= 2 ? ["done", `${v.capable.length} can supply`] : ["attention", `${v.capable.length} can supply`])],
      ["Ceiling", ...(!c ? ["todo", "Not set"] : c.usedBy ? ["todo", "Needs a new one"] : c.status === "awaiting approval" ? ["waiting", "Awaiting approval"] : c.status === "refused" ? ["attention", "Refused"] : ["done", kGBP(c.amount)])],
      ["Start", "todo", s.ready.ok ? "Ready" : ""],
      ["Result", "todo", ""],
    ];
    // The first step not done is where the work is; one waiting or needing attention keeps its colour.
    const first = steps.find((x) => x[1] !== "done");
    if (first?.[1] === "todo") first[1] = "current";
    if (first) first.push(true);
  }
  put(document.querySelector("#steps"), 
    ...steps.map(([name, kind, state, here], i) =>
      el(
        "li",
        { class: kind, "aria-current": here || kind === "current" ? "step" : null },
        el("span", { class: "dot", "aria-hidden": "true" }, kind === "done" ? icon("tick") : kind === "attention" ? "!" : String(i + 1)),
        name,
        el("span", { class: "visually-hidden" }, kind === "done" ? ", done" : kind === "attention" ? ", needs attention" : kind === "waiting" ? ", waiting" : ""),
        state ? el("span", { class: "state" }, state) : null,
      ),
    ),
  );
}

function drawSuppliers(s, v) {
  document.querySelector("#capacity-button").textContent = v.checked ? "Ask again" : "Ask their agents";
  put(document.querySelector("#supplier-list"), 
    ...s.suppliers.map((x) => {
      const cap = x.capacity;
      const name = nameOf(x);
      const out = Boolean(x.error || (cap && !cap.canSupplyWholePackage));
      let chip;
      let more = null;
      if (x.error) {
        chip = el("span", { class: "chip no" }, "✕ No answer");
        more = el("details", { "data-key": `why-${x.id}` }, el("summary", {}, "Why"), el("p", { class: "sub" }, x.error));
      } else if (!cap) {
        chip = el("span", { class: "chip" }, "Not asked");
      } else if (cap.canSupplyWholePackage) {
        chip = el("span", { class: "chip ok" }, `✓ Supplies all${typeof cap.leadDays === "number" ? ` · ${cap.leadDays} days` : ""}`);
      } else {
        const missing = cap.missing.length;
        const short = cap.shortfalls.length;
        chip = el("span", { class: "chip no" }, `✕ ${missing ? `Missing ${missing} line${missing === 1 ? "" : "s"}` : `Short on ${short} categor${short === 1 ? "y" : "ies"}`} · not invited`);
        more = el(
          "details",
          { "data-key": `missing-${x.id}` },
          el("summary", {}, "What it can't supply"),
          el("ul", {}, ...cap.missing.map((m) => el("li", {}, m.description)), ...cap.shortfalls.map((f) => el("li", {}, `${f.category}: can do ${f.can} of ${f.needed} a week`))),
        );
      }
      return el(
        "li",
        { class: `supplier${out ? " out" : ""}` },
        el("div", { class: "supplier-name" }, face(s, name), name),
        chip,
        more,
        el("a", { href: `${x.origin}/.well-known/agent-card.json`, target: "_blank", rel: "noopener", title: x.card ? `Skills: ${x.card.skills.join(", ")}` : new URL(x.origin).host }, "Agent card ↗"),
      );
    }),
  );
}

/** The approval limit on the ceiling's range: who approves which amount. */
function scale(s, amount) {
  const { minBid: lo, maxBid: hi } = s.range ?? { minBid: 250000, maxBid: 400000 };
  const head = s.buyer.head;
  const at = (n) => `${Math.min(100, Math.max(0, ((n - lo) / (hi - lo)) * 100)).toFixed(2)}%`;
  return el(
    "div",
    { class: "scale", style: `--limit: ${at(head.approvalLimit)}; --mark: ${at(amount)}`, role: "img", "aria-label": `${gbp(amount)}: up to ${gbp(head.approvalLimit)} ${firstName(head.name)} approves it herself; above that, the ${s.buyer.approver}.` },
    el("div", { class: "scale-top num" }, el("span", {}, `${kGBP(head.approvalLimit)} limit`)),
    el("div", { class: "scale-bar" }, el("span", { class: "scale-limit" }), Number.isFinite(amount) ? el("span", { class: "scale-mark" }) : null),
    el("div", { class: "scale-labels" }, el("span", {}, `${firstName(head.name)} approves`), el("span", {}, `${capitalise(s.buyer.approver)} approves`)),
  );
}

function ceilingChip(c, s) {
  if (!c) return el("span", { class: "chip" }, "Not set");
  if (c.usedBy && !view(s).result) return el("span", { class: "chip" }, `Used for ${c.usedBy} · set a new one`);
  if (c.status === "awaiting approval") return el("span", { class: "chip warn" }, `Waiting for the ${s.buyer.approver}`);
  if (c.status === "refused") return el("span", { class: "chip no" }, `✕ Refused by ${firstName(c.decidedBy)}`);
  const within = /within/.test(c.decidedBy ?? "");
  return el("span", { class: "chip ok" }, within ? `✓ Within ${firstName(c.decidedBy)}'s own limit` : `✓ Approved by ${firstName(c.decidedBy)}`);
}

function drawCeiling(s, v) {
  const c = s.ceiling;
  const head = s.buyer.head;
  const approver = role() === "director";
  if (c && !c.usedBy) ui.newCeiling = false;
  const summary = v.result && !ui.newCeiling;
  document.querySelector("#ceiling-limit").textContent = `${firstName(head.name)} may approve up to ${gbp(head.approvalLimit)} herself; above that, the ${s.buyer.approver} approves.`;
  document.querySelector("#ceiling-keyline").hidden = summary;
  const meta = c ? [`Set by ${firstName(c.setBy)} ${time(c.setAt).slice(0, 5)}`, c.decidedBy ? `${c.status === "refused" ? "refused" : "approved"} ${time(c.decidedAt).slice(0, 5)}` : null, c.usedBy ? `used for ${c.usedBy}` : null].filter(Boolean).join(" · ") : "";
  put(document.querySelector("#ceiling-status"), 
    el(
      "div",
      { class: "ceiling-state summary" },
      c ? el("p", { class: "ceiling-figure num" }, gbp(c.amount)) : null,
      ceilingChip(c, s),
      meta ? el("p", { class: "ceiling-meta num" }, meta) : null,
      c?.reason ? el("p", { class: "ceiling-meta" }, `Reason: ${c.reason}`) : null,
      approver && !summary && c?.status !== "awaiting approval" ? el("p", { class: "ceiling-meta" }, `${firstName(head.name)} sets the ceiling; anything above her limit comes to you at the top of the page.`) : null,
      summary && !approver && !RUNNING.includes(v.t.state) ? el("button", { type: "button", class: "btn link", onclick: () => { ui.newCeiling = true; draw(App.page.state); document.querySelector("#ceiling-form input").focus(); } }, "Set a new ceiling") : null,
    ),
  );
  const form = document.querySelector("#ceiling-form");
  form.hidden = approver || summary;
  const box = document.querySelector("#ceiling-scale");
  if (form.hidden) put(box, );
  else put(box, scale(s, Number(form.elements.amount.value)));
  if (c?.status !== "awaiting approval" && document.querySelector("#ceiling-note")?.textContent.includes("waits for")) say("#ceiling-note", "");

  // The commercial director's approval, at the top of the page.
  const waiting = approver && c?.status === "awaiting approval";
  const approval = document.querySelector("#approval-box");
  approval.hidden = !waiting;
  document.querySelector("#approver-idle").hidden = !approver || waiting;
  if (waiting) {
    document.querySelector("#approval-amount").textContent = gbp(c.amount);
    document.querySelector("#approval-sub").textContent = `Ceiling set by ${firstName(c.setBy)} at ${time(c.setAt).slice(0, 5)} · ${s.package.site.name}, above her own approval limit`;
    const limitAt = Math.min(100, (head.approvalLimit / c.amount) * 100).toFixed(2);
    put(document.querySelector("#approval-scale"), 
      el(
        "div",
        { class: "scale", style: `--limit: ${limitAt}%`, role: "img", "aria-label": `${gbp(c.amount)}, above ${firstName(head.name)}'s limit of ${gbp(head.approvalLimit)}` },
        el("div", { class: "scale-top num" }, el("span", {}, `${firstName(head.name)}'s limit ${kGBP(head.approvalLimit)}`)),
        el("div", { class: "scale-bar filled" }, el("span", { class: "scale-limit" })),
        el("div", { class: "scale-labels num" }, el("span", {}, "£0"), el("span", {}, gbp(c.amount))),
      ),
    );
  }
}

function drawStart(s, v) {
  const t = v.t;
  const director = role() === "director";
  document.querySelector("#start-controls").hidden = v.result;
  const summary = document.querySelector("#start-summary");
  summary.hidden = !v.result;
  if (v.result) {
    const running = RUNNING.includes(t.state);
    put(summary, 
      el("p", { class: "big" }, `${t.invited.length} supplier${t.invited.length === 1 ? "" : "s"} invited`),
      el("span", { class: "chip num" }, `Started ${time(t.startedAt).slice(0, 5)} · ${windowLabel(t.biddingSeconds)} window`),
      el("p", { class: "ceiling-meta" }, `By ${firstName(t.startedBy)}. ${t.invited.map((i) => i.name).join(", ")}.`),
      el("div", {}, el("button", { type: "button", class: "btn link", disabled: running, title: running ? "Start over once the tender finishes" : null, onclick: resetPage }, "Start over")),
    );
    return;
  }
  const c = s.ceiling;
  const chips = [];
  if (v.capable.length >= 2) chips.push(el("li", { class: "chip ok" }, `✓ ${v.capable.length} suppliers can supply it all`));
  if (c?.status === "approved" && !c.usedBy) chips.push(el("li", { class: "chip ok" }, `✓ Ceiling ${/within/.test(c.decidedBy ?? "") ? `set by ${firstName(c.setBy)}` : `approved by ${firstName(c.decidedBy)}`}`));
  for (const m of s.ready.missing) chips.push(el("li", { class: "chip" }, `○ ${capitalise(m)}`));
  if (s.ready.ok) chips.push(el("li", { class: "chip ok" }, `Invites ${s.ready.invite.join(" and ")}`));
  if (director) chips.push(el("li", { class: "chip" }, `${firstName(s.buyer.head.name)} starts the tender`));
  put(document.querySelector("#readiness"), ...chips);
  document.querySelector("#start-button").disabled = !s.ready.ok || director;
  for (const r of document.querySelectorAll('#window input')) r.disabled = director;
}

/** The sealed bids against the ceiling: the ceiling sits at 92% of the width, or the highest bid does. */
function bars(t) {
  const r = t.result;
  const bids = [...r.bids].sort((a, b) => a.amount - b.amount);
  const top = Math.max(t.ceiling, ...bids.map((b) => b.amount)) / 0.92;
  const at = (n) => (n / top).toFixed(4);
  return el(
    "div",
    { class: "bars", role: "img", "aria-label": `Sealed bids against the ${gbp(t.ceiling)} ceiling: ${bids.map((b) => `${b.name} ${gbp(b.amount)}`).join(", ")}` },
    ...bids.map((b) => {
      const kind = r.winner && b.name === r.winner.name ? "win" : b.amount > t.ceiling ? "over" : "lose";
      return el("div", { class: `bar-row ${kind}` }, el("span", { class: "name", title: b.name }, b.name), el("div", { class: "bar-track" }, el("div", { class: "bar", style: `--w: ${(at(b.amount) * 100).toFixed(2)}%` }), el("span", { class: "bar-value num" }, gbp(b.amount))));
    }),
    el("div", { class: "bar-line", style: `--at: ${at(t.ceiling)}` }),
    el("div", { class: "bar-line-label num", style: `--at: ${at(t.ceiling)}` }, el("span", {}, `Ceiling ${gbp(t.ceiling)}`)),
  );
}

function takingPart(s, t) {
  return el(
    "ul",
    { class: "taking-part" },
    ...t.invited.map((i) => el("li", {}, face(s, i.name, "small"), el("span", { class: "name" }, i.name), el("span", { class: `chip${/fail|reject|cancel/.test(i.state) ? " no" : /complet|bid|sealed/.test(i.state) ? " ok" : ""}` }, i.state), i.error || i.latest ? el("span", { class: "latest" }, i.error ?? i.latest) : null)),
  );
}

function links(t) {
  const evidence = t.receipt?.rounds?.[0];
  const parts = [
    t.watchUrl ? el("a", { href: t.watchUrl, target: "_blank", rel: "noopener" }, "Check the opening in Mattering ↗") : null,
    t.agreement ? el("button", { type: "button", class: "btn link", onclick: () => showAgreement(t) }, "Agreement record") : t.result?.winner ? el("span", { class: "sub" }, "Agreement record: waiting for the log to be cosigned…") : null,
    evidence?.evidence ? el("a", { href: evidence.evidence, target: "_blank", rel: "noopener" }, "Opening evidence ↗") : null,
    evidence?.openedAtDrandRound ? el("span", { class: "sub num" }, `Public clock round ${Number(evidence.openedAtDrandRound).toLocaleString("en-GB")}`) : null,
  ].filter(Boolean);
  return parts.length ? el("div", { class: "result-links" }, ...parts) : null;
}

function drawTender(s, v) {
  const card = document.querySelector("#result-card");
  const wrap = document.querySelector("#tender");
  const t = v.t;
  if (!t) {
    card.className = "card step-card";
    put(wrap, el("div", { class: "result-empty" }, el("span", { class: "icon" }, icon("lock")), el("div", {}, el("h2", { id: "tender-heading" }, "4 · Result"), el("p", { class: "sub" }, "No tender yet. Bids stay sealed until a public clock opens them."))));
    return;
  }
  const r = t.result;
  const from = el("span", { class: "sub" }, `Tender ${t.id} · from Mattering, organiser view`);
  const heading = (text) => el("h2", { id: "tender-heading", class: "visually-hidden" }, text);
  let kind;
  let parts;
  if (RUNNING.includes(t.state) || (t.state === "finished" && !r)) {
    kind = "running";
    const label = { opening: "Opening in Mattering", inviting: "Inviting suppliers", open: "Bidding open" }[t.state] ?? "Opening the bids";
    parts = [
      el("div", { class: "result-top" }, el("span", { class: "chip ok" }, label), from),
      el("p", { class: "headline" }, "Bids are sealed"),
      el("p", { class: "sub" }, `Started by ${firstName(t.startedBy)} at ${time(t.startedAt).slice(0, 5)} · ${windowLabel(t.biddingSeconds)} to bid · ceiling ${gbp(t.ceiling)}, private${t.phase && t.state === "open" ? ` · in Mattering: ${t.phase}` : ""}`),
      el("p", { class: "sealed" }, icon("lock"), "Nobody, Elmbrook included, can read a bid until a public clock opens them all together."),
      takingPart(s, t),
    ];
  } else if (r?.winner) {
    kind = "won";
    parts = [
      el("div", { class: "result-top" }, el("span", { class: "chip solid" }, "✓ Opened"), from),
      el(
        "div",
        { class: "winner" },
        face(s, r.winner.name, "large"),
        el("div", { class: "who" }, el("span", { class: "sub" }, "Winner"), el("b", {}, r.winner.name)),
        el("div", { class: "amount" }, el("b", { class: "num" }, gbp(r.winner.amount)), typeof r.saving === "number" ? el("span", { class: "chip ok num" }, `${gbp(r.saving)} under ceiling`) : null),
      ),
      bars(t),
    ];
  } else if (r || t.state === "no winner") {
    kind = "none";
    parts = [
      el("div", { class: "result-top" }, el("span", { class: "chip warn" }, "No winner"), from),
      el("p", { class: "headline" }, r?.bids.length ? "No bid was within the ceiling" : "No supplier sealed a bid"),
      el("p", { class: "sub" }, "The ceiling stayed private: the suppliers learn only that no bid won."),
      r?.bids.length ? bars(t) : null,
    ];
  } else {
    kind = t.state === "expired" ? "none" : "stopped";
    parts = [
      el("div", { class: "result-top" }, el("span", { class: t.state === "expired" ? "chip warn" : "chip no" }, t.state === "expired" ? "Expired" : "Stopped"), from),
      el("p", { class: "headline" }, t.state === "expired" ? "The tender ended without an opening" : "This tender stopped"),
    ];
  }
  card.className = `card step-card ${kind}`;
  put(wrap, 
    heading(`Tender ${t.id}: ${t.state}`),
    ...parts.filter(Boolean),
    t.error ? el("p", { class: kind === "stopped" ? "reason" : "reason warn" }, t.error) : null,
    kind !== "running" ? el("details", { "data-key": `agents-${t.id}` }, el("summary", {}, "What each supplier's agent did"), takingPart(s, t)) : null,
    links(t),
  );
}

function showAgreement(t) {
  const a = t.agreement;
  put(document.querySelector("#agreement-body"), 
    el("p", { class: "sub" }, "The price, the terms and the parties in one document, signed by Mattering once its public log was cosigned."),
    el("dl", { class: "facts" }, el("dt", {}, "Signed by"), el("dd", {}, a.signedBy), el("dt", {}, "Agreed"), el("dd", { class: "num" }, new Date(a.agreedAt).toLocaleString("en-GB")), el("dt", {}, "Fingerprint"), el("dd", { class: "num" }, a.hash)),
    a.record ? el("details", {}, el("summary", {}, "The signed record"), el("pre", {}, JSON.stringify(a.record, null, 2))) : null,
  );
  document.querySelector("#agreement-dialog").showModal();
}

/** A traffic line in plain words; the call itself stays underneath for anyone checking the protocol. */
function plainWords(x) {
  const failed = /^(failed|refused)/.test(x.outcome);
  if (x.via === "A2A") {
    if (x.request === "agent card read") return [`${x.to}: agent card read`, failed];
    if (/capacity/.test(x.request)) return [`${x.to}: ${failed ? "capacity question failed" : "asked if it can supply it all"}`, failed];
    if (/products/.test(x.request)) return [`${x.to}: ${failed ? "stock list failed" : "asked what it stocks"}`, failed];
    if (/tender/.test(x.request)) return [`${x.to}: ${failed ? "invitation failed" : "invited to the tender"}`, failed];
    if (/^GetTask/.test(x.request)) return [`${x.to}: checked on its task (${x.outcome})`, failed];
    return [`${x.to}: ${x.request}`, failed];
  }
  if (x.request === "start_auction") return [failed ? "Mattering: tender refused" : "Mattering: tender opened", failed];
  if (x.request === "wait_for_next_round") return [failed ? "Mattering: status check failed" : x.outcome === "finished" ? "Mattering: bids opened" : `Mattering: tender ${x.outcome}`, failed];
  return [`${x.to}: ${x.request}`, failed];
}

function drawTraffic(s) {
  const box = document.querySelector("#traffic");
  if (!s.traffic.length) {
    put(box, 
      el(
        "div",
        { class: "diagram", role: "img", "aria-label": "Elmbrook calls each supplier's agent over A2A, and Mattering over MCP for the sealed tender." },
        el("span", { class: "hub" }, "Elmbrook"),
        el(
          "div",
          { class: "legs" },
          el("div", { class: "leg" }, el("span", { class: "arm" }), el("span", { class: "chip ok" }, "A2A"), el("span", { class: "faces" }, ...s.suppliers.slice(0, 4).map((x) => face(s, nameOf(x)))), el("small", {}, "Supplier agents")),
          el("div", { class: "leg" }, el("span", { class: "arm" }), el("span", { class: "chip" }, "MCP"), el("span", { class: "box" }, "Mattering"), el("small", {}, "Sealed tender")),
        ),
      ),
      el("p", { class: "traffic-empty" }, "No calls yet."),
    );
    return;
  }
  put(box, 
    el(
      "ol",
      { class: "timeline" },
      ...s.traffic.map((x) => {
        const [what, failed] = plainWords(x);
        return el(
          "li",
          { class: `${x.via.toLowerCase()}${failed ? " failed" : ""}` },
          el("span", { class: "pin", "aria-hidden": "true" }),
          el("div", { class: "when" }, el("span", { class: "chip" }, x.via), el("time", { datetime: x.at }, time(x.at))),
          el("div", { class: "what" }, what),
          el("span", { class: "wire" }, `${x.request}${x.count ? ` ×${x.count}` : ""} → ${x.outcome}`),
        );
      }),
    ),
  );
}

function draw(s) {
  const v = view(s);
  document.querySelector("#procurement").classList.toggle("has-result", v.result);
  document.querySelector("#avatar").textContent = role() === "director" ? "CD" : initialsOf(s.buyer.head.name).slice(0, 1);
  drawPackage(s);
  drawSteps(s, v);
  drawSuppliers(s, v);
  drawCeiling(s, v);
  drawStart(s, v);
  drawTender(s, v);
  drawTraffic(s);
}

async function resetPage() {
  const page = App.page;
  const r = await page.reset();
  ui.newCeiling = false;
  say("#start-note", r.ok ? "Started over: ask the suppliers again and set a new ceiling. Past tenders stay in Mattering's public log." : r.reason, r.ok ? "ok" : "error");
  await page.refresh();
}

/** The "i" buttons: each shows or hides its step's explanation. */
function wireTips() {
  for (const b of document.querySelectorAll(".info[aria-controls]")) {
    b.addEventListener("click", () => {
      const tip = document.getElementById(b.getAttribute("aria-controls"));
      const open = b.getAttribute("aria-expanded") !== "true";
      b.setAttribute("aria-expanded", String(open));
      tip.hidden = !open;
    });
  }
}

function wire() {
  const page = App.page;
  page.listeners.add(draw);
  wireTips();
  document.querySelector("#role").addEventListener("change", () => page.state && draw(page.state));
  const capacityButton = document.querySelector("#capacity-button");
  capacityButton.addEventListener("click", async () => {
    capacityButton.disabled = true;
    say("#capacity-note", "Asking each supplier's agent over A2A…");
    const r = await page.checkCapacity();
    say("#capacity-note", r.ok ? "" : r.reason, r.ok ? "" : "error");
    capacityButton.disabled = false;
  });
  const ceilingForm = document.querySelector("#ceiling-form");
  ceilingForm.elements.amount.addEventListener("input", () => {
    if (page.state) put(document.querySelector("#ceiling-scale"), scale(page.state, Number(ceilingForm.elements.amount.value)));
  });
  ceilingForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = Number(new FormData(e.currentTarget).get("amount"));
    const r = await page.setCeiling(amount);
    say("#ceiling-note", r.ok ? (r.status === "approved" ? "Set, within your own approval limit." : `Set. It is above your approval limit, so it waits for the ${page.state.buyer.approver}.`) : r.reason, r.ok ? "ok" : "error");
    await page.refresh();
  });
  document.querySelector("#approve").addEventListener("click", async () => {
    const r = await page.decideCeiling(true);
    say("#approval-note", r.ok ? "Approved." : r.reason, r.ok ? "ok" : "error");
    await page.refresh();
  });
  document.querySelector("#refuse").addEventListener("click", async () => {
    const reason = document.querySelector("#refuse-reason").value.trim();
    const r = await page.decideCeiling(false, reason);
    say("#approval-note", r.ok ? "Refused." : r.reason, r.ok ? "ok" : "error");
    await page.refresh();
  });
  const seconds = () => Number(document.querySelector('#window input:checked')?.value ?? 60);
  const dialog = document.querySelector("#start-dialog");
  document.querySelector("#start-button").addEventListener("click", () => {
    const check = page.checkTender({ biddingSeconds: seconds() });
    if (!check.ok) return say("#start-note", check.reason, "error");
    const s = page.state;
    const invite = s.ready.invite;
    put(document.querySelector("#start-rows"), 
      el("div", { class: "row" }, el("span", { class: "stack" }, ...invite.map((n) => face(s, n, "small"))), el("span", {}, el("b", {}, `${invite.length} suppliers`), ` invited: ${invite.join(" and ")}`)),
      el("div", { class: "row" }, el("span", { class: "icon clay" }, icon("lock")), el("span", {}, el("b", { class: "num" }, gbp(s.ceiling.amount)), " ceiling, private: never shown to the suppliers")),
      el("div", { class: "row" }, el("span", { class: "icon" }, icon("clock")), el("span", {}, el("b", {}, windowLabel(seconds())), " to bid, then the lowest bid within the ceiling wins")),
    );
    put(document.querySelector("#start-details"), ...Object.entries(check.details).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
    dialog.dataset.seconds = String(seconds());
    dialog.showModal();
  });
  document.querySelector("#start-cancel").addEventListener("click", () => dialog.close());
  document.querySelector("#start-confirm").addEventListener("click", async () => {
    dialog.close();
    const r = await page.startTender({ biddingSeconds: Number(dialog.dataset.seconds) });
    say("#start-note", r.ok ? `Tender opened; inviting ${r.invited.join(" and ")}.` : r.reason, r.ok ? "ok" : "error");
  });
  document.querySelector("#reset-button").addEventListener("click", resetPage);
  document.querySelector("#agreement-close").addEventListener("click", () => document.querySelector("#agreement-dialog").close());
  page.refresh();
  setInterval(() => page.refresh(), 2000);
}

if (typeof document !== "undefined" && document.querySelector("#procurement")) wire();
