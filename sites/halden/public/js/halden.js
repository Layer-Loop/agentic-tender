// Halden Builders Merchants: the page's data and operations. The page's own tables
// and the assistant's actions (site-actions.js) both call App.page, so they share one
// set of rules. Every fact comes from Halden's server (/api), never from this file.

/** The page's facts that the server does not hold. */
const FACTS = {
  company: "Halden Builders Merchants",
  about: "A national builders' merchant supplying housebuilders and contractors from 140 branches and four regional distribution centres. All fictional.",
  regions: ["North West (Warrington DC)", "Yorkshire and the North East (Wakefield DC)", "Midlands (Burton DC)", "South (Didcot DC)"],
  tradeDesk: "Housebuilders tender packages to Halden through its trade agent. Capacity questions are answered at once; prices come only in a sealed bid, from Halden's pricing rules, when a customer's tender invites Halden.",
  howToReachOurAgent: {
    agentNetwork: "halden_trade_agent, from this site's agent-manifest.json",
    mcpServer: "/mcp on this site: tools products, capacity, receive_invitation (customers only, with the key Halden issued) and award_status",
  },
  cannotDo: ["quote prices outside a tender", "take orders or payments here", "change a customer's trade terms", "share another customer's prices"],
};

export class HaldenPage {
  constructor(base = new URL("../", import.meta.url).href) {
    this.base = base;
    this.products = [];
    this.tenders = [];
  }

  async api(path) {
    const response = await fetch(new URL(`api/${path}`, this.base));
    const body = await response.json();
    if (!response.ok) {
      return { ok: false, reason: body.error ?? `Halden's server answered ${response.status}` };
    }
    return body;
  }

  /** The products Halden stocks, with list prices before trade discount. */
  async listProducts() {
    const body = await this.api("products");
    if (body.ok === false) return body;
    this.products = body.products;
    return { ok: true, merchant: body.merchant, products: body.products };
  }

  /** Whether Halden can supply a package on its schedule. No prices. */
  async checkCapacity(packageId) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(packageId ?? "")) {
      return { ok: false, reason: "A package reference looks like LR2-PKG-41-80." };
    }
    const body = await this.api(`capacity?package=${encodeURIComponent(packageId)}`);
    return body.ok === false ? body : { ok: true, ...body };
  }

  /** The tenders Halden has been invited to: amounts only once each is over; the floor never. */
  async recentTenders() {
    const body = await this.api("tenders");
    if (body.ok === false) return body;
    this.tenders = body.tenders;
    return { ok: true, tenders: body.tenders };
  }

  getState() {
    return { facts: FACTS, products: this.products, tenders: this.tenders };
  }
}

// ---- Rendering: the page's own tables, from the same operations. ----

const pounds = (n) => `£${Number(n).toLocaleString("en-GB", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
};
const STATE_WORDS = { pricing: "Pricing", declined: "Declined", bidding: "Bid sealed", won: "Won", lost: "Not won", "no winner": "No winner", ended: "Ended", error: "Error" };

function renderProducts(target, products) {
  const body = target.querySelector("tbody");
  body.replaceChildren(...products.map((p) => el("tr", {}, el("td", {}, p.name), el("td", {}, p.category ?? ""), el("td", {}, p.unit ?? ""), el("td", { class: "num" }, pounds(p.listPrice)), el("td", { class: "sku" }, p.sku))));
}

function renderTenders(target, tenders) {
  if (!tenders.length) {
    target.replaceChildren(el("p", { class: "muted" }, "No invitations yet. When a customer's tender invites Halden, it appears here as it happens."));
    return;
  }
  target.replaceChildren(
    ...tenders.map((t) => {
      const steps = el("ol", { class: "steps" }, ...t.activity.map((a) => el("li", { class: `step ${a.kind}` }, el("time", { datetime: a.at }, new Date(a.at).toLocaleTimeString("en-GB")), " ", a.text)));
      const head = el("header", {}, el("strong", {}, t.customer), " · ", t.packageId ?? "package not yet read", " ", el("span", { class: `pill ${t.state.replace(" ", "-")}` }, STATE_WORDS[t.state] ?? t.state));
      return el("article", { class: "tender" }, head, t.reason ? el("p", { class: "reason" }, t.reason) : "", steps);
    }),
  );
}

export class App {
  static page = new HaldenPage();

  static async start() {
    const products = document.querySelector("#products");
    const tenders = document.querySelector("#activity-list");
    const r = await App.page.listProducts();
    if (r.ok) renderProducts(products, r.products);
    else products.querySelector("tbody").replaceChildren(el("tr", {}, el("td", { colspan: "5" }, r.reason)));
    const refresh = async () => {
      const t = await App.page.recentTenders();
      if (t.ok) renderTenders(tenders, t.tenders);
    };
    await refresh();
    setInterval(refresh, 3000);
    document.querySelector("#mcp-url").textContent = new URL("mcp", App.page.base).href;
    document.querySelector("#network-url").textContent = new URL("halden_trade_agent", App.page.base).href;
  }
}

if (typeof document !== "undefined" && document.querySelector("#products")) {
  App.start().catch((error) => console.error("Halden page failed to load its data", error));
}
