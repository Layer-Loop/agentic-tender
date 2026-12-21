// The tender page: each tender this browser takes part in, as its organiser or a bidder,
// read from Mattering with the token kept here. Nothing is sent anywhere else.
import { Mattering, Tokens, el, money } from "./mattering.js";

const list = document.querySelector("#tenders");
const empty = document.querySelector("#empty");

/** One tender's card, kept up to date until it is over. */
class TenderCard {
  constructor(entry) {
    this.entry = entry;
    this.card = el("article", "", "panel tender");
    this.card.id = entry.auctionId;
    this.body = el("div");
    const head = el("header");
    head.append(el("h2", entry.item || entry.auctionId), el("p", `${entry.role === "organiser" ? "You organise this tender" : "You bid"} as ${entry.name} · ${entry.auctionId}`, "sub"));
    this.card.append(head, this.body);
    list.append(this.card);
    void this.follow();
  }

  async follow() {
    let status;
    for (let i = 0; i < 2000; i++) {
      try {
        status = i === 0 ? await Mattering.call("auction_status", { token: this.entry.token }) : await Mattering.call("wait_for_next_round", { token: this.entry.token, maxSeconds: 20 });
        this.draw(status);
        if (["finished", "cancelled"].includes(status.state) || String(status.state).startsWith("expired")) return;
      } catch (error) {
        this.body.replaceChildren(el("p", `Mattering could not be read: ${error.message}`, "error"));
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }

  draw(s) {
    const t = s.terms || {};
    const unit = t.unit;
    const parts = [el("p", "", "state")];
    parts[0].append(el("strong", "Where it stands: "), document.createTextNode(s.state));
    const facts = el("dl", "", "facts");
    const add = (k, v) => facts.append(el("dt", k), el("dd", v));
    add("Bids", `${money(t.minBid, unit)} to ${money(t.maxBid, unit)}; the ${t.rule === "lowest-bid" ? "lowest" : "highest"} wins`);
    add("Bidders", `${s.bidders?.joined ?? 0} of ${s.bidders?.invited ?? "?"} joined`);
    if (s.you) add("Your bid", s.you.youHaveBid ? "sealed" : s.you.yourLodgedBid !== undefined ? "lodged: sealed for you when bidding opens" : "not yet");
    parts.push(facts);
    if (this.entry.role === "organiser" && s.invites?.length && String(s.state).startsWith("waiting")) {
      const inv = el("div");
      const ol = el("ol", "", "invites");
      for (const code of s.invites) ol.append(el("li", code));
      inv.append(el("p", "Invitations not yet used: send each to one bidder."), ol);
      parts.push(inv);
    }
    if (this.entry.role === "organiser" && String(s.state).startsWith("waiting") && (s.bidders?.joined ?? 0) >= 2) {
      const open = el("button", "Open bidding now");
      open.addEventListener("click", async () => {
        open.disabled = true;
        try {
          this.draw(await Mattering.call("open_auction", { token: this.entry.token }));
        } catch (error) {
          open.disabled = false;
          parts.push(el("p", error.message, "error"));
        }
      });
      parts.push(el("p", "Bidding opens by itself once every bidder has joined; you can open it now, with those who have."), open);
    }
    if (s.bidding?.phase === "open") parts.push(el("p", `Bidding closes in about ${s.bidding.secondsUntilClose} s; the bids open together about ${s.bidding.secondsUntilBidsOpen} s from now.`));
    if (s.result) {
      const r = s.result;
      const res = el("section", "", "result");
      res.append(el("h3", r.winner ? `${r.winner.name} won at ${money(r.winner.amount, unit)}` : "No winner"));
      if (r.reserveMet === false) res.append(el("p", "No bid was within the reserve."));
      if (r.bids) {
        const table = el("table");
        const tr = el("tr");
        tr.append(el("th", "Bidder"), el("th", "Bid"), el("th", "Status"));
        table.append(tr);
        for (const b of r.bids) {
          const row = el("tr");
          row.append(el("td", b.name), el("td", money(b.amount, unit)), el("td", b.status));
          table.append(row);
        }
        res.append(table);
      }
      if (r.yourBid !== undefined && r.yourBid !== null) res.append(el("p", `Your bid: ${money(r.yourBid, unit)}.`));
      const evidence = s.receipt?.rounds?.[0]?.evidence;
      if (evidence) {
        const a = el("a", "The evidence, on the public log");
        a.href = evidence;
        a.target = "_blank";
        a.rel = "noopener";
        res.append(el("p", "Anyone can check the result: "), a);
      }
      if (s.agreement?.hash) res.append(el("p", `Agreement record ${s.agreement.hash}, signed by ${s.agreement.signedBy ?? "Mattering"}.`, "sub"));
      parts.push(res);
    }
    this.body.replaceChildren(...parts);
  }
}

const wanted = location.hash.slice(1);
const entries = Tokens.all().filter((e) => !wanted || e.auctionId === wanted);
empty.hidden = entries.length > 0;
if (wanted && !entries.length) empty.textContent = "This browser does not take part in that tender. Its organiser and each bidder see it on this page in the browser they started or joined it in.";
for (const e of entries) new TenderCard(e);
if (wanted && entries.length) {
  const all = el("a", "Every tender in this browser");
  all.href = "tender.html";
  document.querySelector("#all").replaceChildren(all);
}
