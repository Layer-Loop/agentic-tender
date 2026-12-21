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

const role = () => document.querySelector("#role")?.value ?? "head";
const say = (where, text, kind = "") => {
  const node = document.querySelector(where);
  if (node) {
    node.textContent = text;
    node.className = `form-note ${kind}`;
  }
};

function drawPackage(s) {
  const p = s.package;
  const byCategory = new Map();
  for (const l of p.lines) byCategory.set(l.category, (byCategory.get(l.category) ?? 0) + 1);
  document.querySelector("#package-title").textContent = p.title;
  document.querySelector("#package-facts").replaceChildren(
    ...[
      ["Reference", p.id],
      ["Site", p.site.address],
      ["Plots", `${p.plots.from} to ${p.plots.to} (${p.plots.to - p.plots.from + 1} homes)`],
      ["Call-offs", `${p.schedule.length} weeks, two plots a week, from ${new Date(p.schedule[0].from).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`],
      ["Payment", p.payment],
      ["Price covers", p.priceCovers],
    ].flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]),
  );
  document.querySelector("#package-lines-count").textContent = `${p.lines.length} lines in ${byCategory.size} categories`;
  const body = document.querySelector("#package-lines tbody");
  if (body.childElementCount !== p.lines.length) {
    body.replaceChildren(...p.lines.map((l) => el("tr", {}, el("td", {}, l.category), el("td", {}, el("strong", {}, l.description), el("span", { class: "sub" }, l.spec)), el("td", { class: "num" }, l.quantity.toLocaleString("en-GB")), el("td", {}, l.unit))));
  }
}

function drawSuppliers(s) {
  const list = document.querySelector("#supplier-list");
  list.replaceChildren(
    ...s.suppliers.map((x) => {
      const cap = x.capacity;
      const verdict = x.error ? el("span", { class: "pill no" }, "No answer") : !cap ? el("span", { class: "pill" }, "Not asked yet") : cap.canSupplyWholePackage ? el("span", { class: "pill yes" }, "Can supply it all") : el("span", { class: "pill no" }, "Cannot supply it all");
      const detail = x.error
        ? el("p", { class: "sub" }, x.error)
        : cap
          ? el(
              "p",
              { class: "sub" },
              cap.canSupplyWholePackage ? `Lead time ${cap.leadDays ?? "?"} days. Will be invited.` : [cap.missing.length ? `Cannot supply: ${cap.missing.map((m) => m.description).slice(0, 3).join(", ")}${cap.missing.length > 3 ? ` and ${cap.missing.length - 3} more` : ""}. ` : "", cap.shortfalls.length ? `Short of weekly capacity: ${cap.shortfalls.map((f) => f.category).join(", ")}. ` : "", "Not invited."].join(""),
            )
          : null;
      return el(
        "li",
        { class: "supplier" },
        el("div", { class: "supplier-top" }, el("strong", {}, x.card?.name ?? x.id), verdict),
        el("p", { class: "sub" }, el("a", { href: `${x.origin}/.well-known/agent-card.json`, target: "_blank", rel: "noopener" }, "Agent card"), x.card ? ` · skills: ${x.card.skills.join(", ")}` : ` · ${new URL(x.origin).host}`),
        detail,
      );
    }),
  );
}

function drawCeiling(s) {
  const c = s.ceiling;
  const head = s.buyer.head;
  document.querySelector("#ceiling-limit").textContent = `${head.name.split(",")[0]} may approve up to ${gbp(head.approvalLimit)} herself; above that, the ${s.buyer.approver} approves.`;
  const status = document.querySelector("#ceiling-status");
  status.replaceChildren(
    !c
      ? el("p", { class: "sub" }, "No ceiling yet.")
      : el(
          "div",
          { class: `ceiling-state ${c.status.replace(/ /g, "-")}` },
          el("div", { class: "figures" }, el("div", {}, el("span", { class: "label" }, "Ceiling"), el("strong", {}, gbp(c.amount))), el("div", {}, el("span", { class: "label" }, "Status"), el("strong", {}, c.usedBy ? "used" : c.status))),
          el("p", { class: "sub" }, `Set by ${c.setBy} at ${time(c.setAt)}.${c.decidedBy ? ` ${c.status === "refused" ? "Refused" : "Approved"} by ${c.decidedBy} at ${time(c.decidedAt)}.` : ""}${c.reason ? ` Reason: ${c.reason}` : ""}${c.usedBy ? ` Used for tender ${c.usedBy}: the next tender needs its own.` : ""}`),
        ),
  );
  if (c?.status !== "awaiting approval" && document.querySelector("#ceiling-note")?.textContent.includes("waits for")) say("#ceiling-note", "");
  const approver = role() === "director";
  document.querySelector("#ceiling-form").hidden = approver;
  const box = document.querySelector("#approval-box");
  box.hidden = !(approver && c?.status === "awaiting approval");
  document.querySelector("#approver-idle").hidden = !approver || c?.status === "awaiting approval";
  if (!box.hidden) document.querySelector("#approval-amount").textContent = gbp(c.amount);
}

function drawStart(s) {
  const ready = s.ready;
  document.querySelector("#readiness").replaceChildren(
    ...(ready.ok ? [el("li", { class: "ok" }, `Ready. Invites: ${ready.invite.join(", ")}.`)] : ready.missing.map((m) => el("li", {}, m))),
  );
  document.querySelector("#start-button").disabled = !ready.ok || role() === "director";
}

function drawTenders(s) {
  const wrap = document.querySelector("#tender");
  const t = s.tenders[0];
  if (!t) {
    wrap.replaceChildren(el("p", { class: "sub" }, "No tender yet."));
    return;
  }
  const r = t.result;
  const parts = [
    el("div", { class: "card-head" }, el("h3", {}, `Tender ${t.id}`), el("span", { class: `pill state-${t.state.replace(/ /g, "-")}` }, t.state)),
    el("p", { class: "sub" }, `Started by ${t.startedBy} at ${time(t.startedAt)}. ${t.biddingSeconds} s bidding window. Ceiling ${gbp(t.ceiling)}, private.${t.phase && t.state === "open" ? ` In Mattering: ${t.phase}.` : ""}`),
    el(
      "table",
      { class: "invited" },
      el("thead", {}, el("tr", {}, el("th", {}, "Supplier"), el("th", {}, "Its agent's task"), el("th", {}, "Latest"))),
      el("tbody", {}, ...t.invited.map((i) => el("tr", {}, el("td", {}, i.name), el("td", {}, el("span", { class: "pill" }, i.state)), el("td", { class: "sub" }, i.error ?? i.latest ?? "")))),
    ),
    r
      ? el(
          "div",
          { class: `result ${r.winner ? "won" : "none"}` },
          el("h3", {}, r.winner ? `${r.winner.name} won at ${gbp(r.winner.amount)}` : "No winner: no bid was within the ceiling"),
          r.winner ? el("p", {}, `${gbp(r.saving)} below Elmbrook's ceiling of ${gbp(t.ceiling)}.`) : null,
          r.bids.length ? el("table", { class: "bids" }, el("thead", {}, el("tr", {}, el("th", {}, "Bid"), el("th", { class: "num" }, "Amount"))), el("tbody", {}, ...[...r.bids].sort((a, b) => a.amount - b.amount).map((b) => el("tr", {}, el("td", {}, b.name), el("td", { class: "num" }, gbp(b.amount)))))) : null,
        )
      : null,
    t.agreement
      ? el(
          "div",
          { class: "agreement" },
          el("h3", {}, "Agreement record"),
          el("p", { class: "sub" }, `Signed by ${t.agreement.signedBy} at ${time(t.agreement.agreedAt)}: the price, the terms and the parties in one signed document. Fingerprint ${t.agreement.hash.slice(0, 24)}…`),
        )
      : null,
    t.watchUrl ? el("p", {}, el("a", { href: t.watchUrl, target: "_blank", rel: "noopener" }, "Check every bid and the opening in Mattering"), el("span", { class: "sub" }, " (anyone can)")) : null,
    t.receipt?.rounds?.[0]?.evidence ? el("p", { class: "sub" }, "The opening's evidence, in Mattering's public log: ", el("a", { href: t.receipt.rounds[0].evidence, target: "_blank", rel: "noopener" }, "anyone can check it"), `, opened at public clock round ${t.receipt.rounds[0].openedAtDrandRound}.`) : null,
    t.error ? el("p", { class: "reason" }, t.error) : null,
  ];
  wrap.replaceChildren(...parts.filter(Boolean));
}

function drawTraffic(s) {
  const list = document.querySelector("#traffic-list");
  list.replaceChildren(
    ...(s.traffic.length
      ? s.traffic.map((x) => el("li", { class: `traffic-${x.via.toLowerCase()}` }, el("span", { class: "traffic-time" }, time(x.at)), el("span", { class: "traffic-via" }, x.via), el("span", { class: "traffic-to" }, `→ ${x.to}`), el("span", { class: "traffic-req" }, x.request, x.count ? el("b", {}, ` ×${x.count}`) : null), el("span", { class: "traffic-out" }, x.outcome)))
      : [el("li", { class: "empty" }, "Nothing yet.")]),
  );
}

function draw(s) {
  drawPackage(s);
  drawSuppliers(s);
  drawCeiling(s);
  drawStart(s);
  drawTenders(s);
  drawTraffic(s);
}

function wire() {
  const page = App.page;
  page.listeners.add(draw);
  document.querySelector("#role").addEventListener("change", () => page.state && draw(page.state));
  const capacityButton = document.querySelector("#capacity-button");
  capacityButton.addEventListener("click", async () => {
    capacityButton.disabled = true;
    say("#capacity-note", "Asking each supplier's agent over A2A…");
    const r = await page.checkCapacity();
    say("#capacity-note", r.ok ? "" : r.reason, r.ok ? "" : "error");
    capacityButton.disabled = false;
  });
  document.querySelector("#ceiling-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = Number(new FormData(e.currentTarget).get("amount"));
    const r = await page.setCeiling(amount);
    say("#ceiling-note", r.ok ? (r.status === "approved" ? "Set, within your own approval limit." : `Set. It is above your approval limit, so it waits for the ${page.state.buyer.approver}.`) : r.reason, r.ok ? "" : "error");
    await page.refresh();
  });
  document.querySelector("#approve").addEventListener("click", async () => {
    const r = await page.decideCeiling(true);
    say("#approval-note", r.ok ? "Approved." : r.reason, r.ok ? "" : "error");
    await page.refresh();
  });
  document.querySelector("#refuse").addEventListener("click", async () => {
    const reason = document.querySelector("#refuse-reason").value.trim();
    const r = await page.decideCeiling(false, reason);
    say("#approval-note", r.ok ? "Refused." : r.reason, r.ok ? "" : "error");
    await page.refresh();
  });
  const dialog = document.querySelector("#start-dialog");
  document.querySelector("#start-button").addEventListener("click", () => {
    const seconds = Number(document.querySelector("#window").value);
    const check = page.checkTender({ biddingSeconds: seconds });
    if (!check.ok) return say("#start-note", check.reason, "error");
    document.querySelector("#start-details").replaceChildren(...Object.entries(check.details).flatMap(([k, v]) => [el("dt", {}, k), el("dd", {}, v)]));
    dialog.dataset.seconds = String(seconds);
    dialog.showModal();
  });
  document.querySelector("#start-cancel").addEventListener("click", () => dialog.close());
  document.querySelector("#start-confirm").addEventListener("click", async () => {
    dialog.close();
    const r = await page.startTender({ biddingSeconds: Number(dialog.dataset.seconds) });
    say("#start-note", r.ok ? `Tender opened; inviting ${r.invited.join(" and ")}.` : r.reason, r.ok ? "" : "error");
  });
  document.querySelector("#reset-button").addEventListener("click", async () => {
    const r = await page.reset();
    say("#start-note", r.ok ? "Started over: ask the suppliers again and set a new ceiling. Past tenders stay in Mattering's public log." : r.reason, r.ok ? "" : "error");
    await page.refresh();
  });
  page.refresh();
  setInterval(() => page.refresh(), 2000);
}

if (typeof document !== "undefined" && document.querySelector("#procurement")) wire();
