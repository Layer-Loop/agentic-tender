// The two forms a person fills in on mattering.ai: starting a sealed tender, and joining one
// with an invitation. Both run in a window that another site's assistant opened through
// the action bridge, and both also work on this site's own page. Every setting, the
// reserve, each limit and each bid is typed here by the person; no agent chooses one, and
// none goes back to the chat.
import { Mattering, Tokens, tenderPage, el, wholeOf, money } from "./mattering.js";

/** Bidding windows a person may choose, in seconds. */
export const WINDOWS = [60, 120, 300, 600];
const windowWords = (s) => (s < 120 ? `${s} seconds` : `${s / 60} minutes`);

/** The term sheet's lines, in words, from Mattering's terms. */
export function sheetLines(terms) {
  const sheet = terms?.sheet || {};
  const lines = [];
  if (sheet.product) lines.push(["Product", sheet.product.name + (sheet.product.identifier ? ` (${sheet.product.identifier})` : "")]);
  if (sheet.quantity) lines.push(["Quantity", `${sheet.quantity.amount} ${sheet.quantity.unit}`]);
  for (const [key, label] of [["specification", "Specification"], ["delivery", "Delivery"], ["payment", "Payment"], ["priceCovers", "The price covers"]]) if (sheet[key]) lines.push([label, sheet[key]]);
  for (const o of sheet.other || []) lines.push([o.label, o.text]);
  return lines;
}

/** A labelled field. */
function field(name, label, { type = "text", value = "", hint = "", required = true, options, attrs = {} } = {}) {
  const wrap = el("div", "", "field");
  const id = `f-${name}`;
  const lab = el("label", label);
  lab.htmlFor = id;
  let input;
  if (options) {
    input = el("select");
    for (const [v, words] of options) {
      const o = el("option", words);
      o.value = String(v);
      if (String(v) === String(value)) o.selected = true;
      input.append(o);
    }
  } else if (type === "textarea") {
    input = el("textarea");
    input.rows = 2;
    input.value = value ?? "";
  } else {
    input = el("input");
    input.type = type;
    input.value = value ?? "";
  }
  input.id = id;
  input.name = name;
  input.required = required;
  for (const [k, v] of Object.entries(attrs)) input.setAttribute(k, v);
  wrap.append(lab, input);
  if (hint) {
    const h = el("p", hint, "hint");
    h.id = `${id}-hint`;
    input.setAttribute("aria-describedby", h.id);
    wrap.append(h);
  }
  return wrap;
}

/** A definition list of [term, description] pairs. */
function facts(pairs) {
  const dl = el("dl", "", "facts");
  for (const [k, v] of pairs) dl.append(el("dt", k), el("dd", v));
  return dl;
}

/** The buttons, an error line and the "who asked" line every form shows. */
function frame(form, { confirm, caller, onCancel }) {
  const error = el("p", "", "error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const ok = el("button", confirm);
  ok.type = "submit";
  const actions = el("div", "", "actions");
  actions.append(ok);
  if (onCancel) {
    const cancel = el("button", "Cancel", "secondary");
    cancel.type = "button";
    cancel.addEventListener("click", onCancel);
    actions.append(cancel);
  }
  form.append(error, actions);
  const fail = (message) => {
    error.textContent = message;
    error.hidden = false;
    ok.disabled = false;
    error.scrollIntoView({ block: "nearest" });
  };
  const busy = (yes) => (ok.disabled = yes);
  return { fail, busy, asked: caller ? el("p", `The assistant on ${caller} asked for this. Type the settings here, not in the chat: the chat gets back only what this window says it will.`, "asked") : null };
}

/**
 * Start a sealed tender in Mattering, as its organiser.
 */
export class StartForm {
  /**
   * Show the form and wait for the person.
   *
   * :param box: Where to show it.
   * :param prefill: What the asking assistant already knows: item, unit, rule, minBid, maxBid, bidders, biddingSeconds, organisation, terms. The person may change any of it.
   * :param caller: The host of the site whose assistant asked, or "" on this site's own page.
   * :return: A promise of { ok: true, auctionId, invites, tenderPage, ... } or { ok: false, reason }.
   */
  static show(box, prefill = {}, caller = "") {
    return new Promise((resolve) => {
      const p = prefill || {};
      const sheet = p.terms || {};
      const form = el("form", "", "panel");
      form.noValidate = true;
      const { fail, busy, asked } = frame(form, {
        confirm: "Start the tender in Mattering",
        caller,
        onCancel: caller ? () => resolve({ ok: false, reason: "The person cancelled in Mattering's window. Nothing was started." }) : null,
      });
      const fs1 = el("fieldset");
      fs1.append(
        el("legend", "The tender"),
        field("organisation", "Your organisation", { value: p.organisation ?? "", attrs: { maxlength: "80", autocomplete: "organization" } }),
        field("what", "What is being tendered, in one line", { value: p.item ?? "", attrs: { maxlength: "200" } }),
        field("rule", "Which bid wins", { value: p.rule ?? "lowest-bid", options: [["lowest-bid", "The lowest: you are buying"], ["highest-bid", "The highest: you are selling"]] }),
        field("unit", "Currency or unit of the bids", { value: p.unit ?? "GBP", attrs: { maxlength: "12" } }),
        field("minBid", "Lowest bid allowed", { type: "text", value: p.minBid ?? "", attrs: { inputmode: "numeric" } }),
        field("maxBid", "Highest bid allowed", { type: "text", value: p.maxBid ?? "", attrs: { inputmode: "numeric" }, hint: "Bidders see this range." }),
        field("bidders", "How many bidders to invite", { value: p.bidders ?? 2, options: [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => [n, String(n)]) }),
        field("biddingSeconds", "How long bidding stays open", { value: WINDOWS.includes(p.biddingSeconds) ? p.biddingSeconds : 120, options: WINDOWS.map((s) => [s, windowWords(s)]) }),
        field("reserve", "Your reserve (optional, private)", { required: false, attrs: { inputmode: "numeric", autocomplete: "off" }, hint: "No winner unless the best bid is within it. Sealed before any bid; bidders know there is one but never see it. It is not sent to the chat." }),
      );
      const fs2 = el("fieldset");
      fs2.append(
        el("legend", "Terms every bid is for (optional)"),
        field("specification", "What exactly is supplied", { type: "textarea", required: false, value: sheet.specification ?? "" }),
        field("delivery", "Delivery", { type: "textarea", required: false, value: sheet.delivery ?? "" }),
        field("payment", "Payment", { type: "textarea", required: false, value: sheet.payment ?? "" }),
        field("priceCovers", "What the price covers", { type: "textarea", required: false, value: sheet.priceCovers ?? "" }),
      );
      form.prepend(fs1, fs2);
      const intro = el("section", "", "intro");
      intro.append(
        el("h1", "Start a sealed tender"),
        ...(asked ? [asked] : []),
        el("p", "Each invited bidder seals one bid. Nobody, you included, can read a bid until bidding closes and a public clock opens them all together. The terms below cannot change once the tender starts. If no bid is within your reserve, there is no winner."),
      );
      box.replaceChildren(intro, form);
      form.elements.organisation.focus();

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const f = form.elements;
        const minBid = wholeOf(f.minBid.value);
        const maxBid = wholeOf(f.maxBid.value);
        const reserve = wholeOf(f.reserve.value);
        if (!f.what.value.trim()) return fail("Say what is being tendered.");
        if (!(Number.isInteger(minBid) && Number.isInteger(maxBid) && maxBid > minBid)) return fail("The lowest and highest bids allowed are whole numbers, the highest above the lowest.");
        if (reserve !== undefined && !(Number.isInteger(reserve) && reserve >= minBid && reserve <= maxBid)) return fail("The reserve is a whole number within the range bidders may bid in.");
        const terms = Object.fromEntries(["specification", "delivery", "payment", "priceCovers"].map((k) => [k, f[k].value.trim()]).filter(([, v]) => v));
        const args = {
          item: f.what.value.trim(),
          unit: f.unit.value.trim() || "GBP",
          minBid,
          maxBid,
          rule: f.rule.value,
          bidders: Number(f.bidders.value),
          biddingSeconds: Number(f.biddingSeconds.value),
          ...(f.organisation.value.trim() ? { organisation: f.organisation.value.trim() } : {}),
          ...(reserve !== undefined ? { reserve, reservePrivate: true, decisionDays: 0 } : {}),
          ...(Object.keys(terms).length ? { terms } : {}),
        };
        busy(true);
        try {
          const r = await Mattering.call("start_auction", args);
          Tokens.keep({ auctionId: r.auctionId, token: r.token, role: "organiser", name: args.organisation || "The organiser", item: args.item, at: new Date().toISOString() });
          const page = tenderPage(r.auctionId);
          const done = el("section", "", "panel confirmation");
          const list = el("ol", "", "invites");
          for (const code of r.invites) list.append(el("li", code));
          done.append(
            el("h2", "The tender is open for bidders to join"),
            el("p", `Send each bidder one of these invitations. Each joins with its own: the tender opens for bidding once all ${r.invites.length} have joined.`),
            list,
            el("p", "Follow it, open bidding early and see the result on the tender page, in this browser:"),
          );
          const link = el("a", "Open the tender page");
          link.href = page;
          link.target = "_blank";
          done.append(link);
          box.replaceChildren(done);
          resolve({ ok: true, auctionId: r.auctionId, invites: r.invites, bidders: r.invites.length, biddingSeconds: args.biddingSeconds, item: args.item, rule: args.rule, range: `${args.minBid}–${args.maxBid} ${args.unit}`, reserve: reserve !== undefined ? "set by the person, private: not shown here" : "none", tenderPage: page, note: "Started in Mattering after the person confirmed the terms in Mattering's window. Give each bidder its own invitation. The organiser's token stays in that window's browser; the tender page shows the result there." });
        } catch (error) {
          busy(false);
          fail(`Mattering did not start it: ${error.message}`);
        }
      });
    });
  }
}

/**
 * Join a sealed tender with an invitation, and lodge the bid.
 */
export class JoinForm {
  /**
   * Show the tender's terms and the bidder's form, and wait for the person.
   *
   * :param box: Where to show it.
   * :param invite: The invitation (inv_…).
   * :param caller: The host of the site whose assistant asked, or "" on this site's own page.
   * :param organisation: The bidder's organisation, if the asking assistant knows it.
   * :return: A promise of { ok: true, auctionId, bid: "sealed" | "lodged", tenderPage, ... } or { ok: false, reason }.
   */
  static async show(box, invite, caller = "", organisation = "") {
    let preview;
    try {
      preview = await Mattering.call("join_auction", { invite });
    } catch (error) {
      box.replaceChildren(el("section", "", "panel"));
      box.firstChild.append(el("h1", "This invitation cannot be used"), el("p", error.message));
      return { ok: false, reason: `Mattering refused the invitation: ${error.message}` };
    }
    const t = preview.terms;
    const buying = t.rule === "lowest-bid";
    return new Promise((resolve) => {
      const form = el("form", "", "panel");
      form.noValidate = true;
      const { fail, busy, asked } = frame(form, {
        confirm: "Join and seal my bid",
        caller,
        onCancel: caller ? () => resolve({ ok: false, reason: "The person cancelled in Mattering's window. Nothing was joined." }) : null,
      });
      const terms = el("section", "", "panel");
      terms.setAttribute("aria-label", "The tender's terms");
      terms.append(
        el("h2", "The terms"),
        facts([
          ["Organiser", preview.organiser],
          ["What", t.item],
          ["Bids", `From ${money(t.minBid, t.unit)} to ${money(t.maxBid, t.unit)}`],
          ["Who wins", buying ? "The lowest bid" : "The highest bid"],
          ...(t.reserveVisibility === "private" ? [["Reserve", "The organiser has a private reserve: no winner unless the best bid is within it. Its amount is never shown."]] : t.reserve !== undefined ? [["Reserve", money(t.reserve, t.unit)]] : []),
          ...sheetLines(t),
        ]),
        el("p", "Your bid is sealed and binding: it cannot be changed or withdrawn. Nobody, the organiser included, can read it until bidding closes and a public clock opens every bid together.", "hint"),
      );
      const fs = el("fieldset");
      fs.append(
        el("legend", "Your bid"),
        field("organisation", "Your organisation", { value: organisation, attrs: { maxlength: "80", autocomplete: "organization" } }),
        field("limit", buying ? "The least you will accept" : "The most you will pay", { attrs: { inputmode: "numeric", autocomplete: "off" }, hint: `Mattering refuses a bid ${buying ? "below" : "above"} it. Never shown to anyone.` }),
        field("bid", "Your bid", { attrs: { inputmode: "numeric", autocomplete: "off" }, hint: "Sealed for you the moment bidding opens, or at once if it is open. Not sent to the chat." }),
      );
      const agree = el("label", "", "agree");
      const box1 = el("input");
      box1.type = "checkbox";
      box1.name = "agree";
      agree.append(box1, document.createTextNode(" I have read these terms, and bid for exactly them."));
      fs.append(agree);
      form.prepend(fs);
      const intro = el("section", "", "intro");
      intro.append(el("h1", `Join ${preview.organiser}'s sealed tender`), ...(asked ? [asked] : []));
      box.replaceChildren(intro, terms, form);
      form.elements.organisation.focus();

      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const f = form.elements;
        const limit = wholeOf(f.limit.value);
        const bid = wholeOf(f.bid.value);
        if (!f.agree.checked) return fail("Confirm that you bid for exactly these terms.");
        if (!Number.isInteger(limit) || !Number.isInteger(bid)) return fail("Your limit and your bid are whole numbers.");
        if (buying ? bid < limit : bid > limit) return fail(`Your bid is ${buying ? "below" : "above"} your own limit.`);
        busy(true);
        try {
          const r = await Mattering.call("join_auction", { invite, termsConfirmed: true, limit, autonomous: true, bid, approvedByUser: true, ...(f.organisation.value.trim() ? { organisation: f.organisation.value.trim() } : {}) });
          Tokens.keep({ auctionId: r.auctionId, token: r.token, role: "bidder", name: r.name, item: t.item, at: new Date().toISOString() });
          const page = tenderPage(r.auctionId);
          const state = r.bidSealed ? "sealed" : "lodged";
          const done = el("section", "", "panel confirmation");
          const link = el("a", "Open the tender page");
          link.href = page;
          link.target = "_blank";
          done.append(
            el("h2", r.bidSealed ? "You have joined, and your bid is sealed" : "You have joined, and your bid is lodged"),
            el("p", r.bidSealed ? "Bidding is open, and your bid is sealed. Nobody can read it until the bids open together." : "Mattering seals your bid for you the moment bidding opens: you do not need to be here then."),
            el("p", "The tender page shows where it stands and the result, in this browser:"),
            link,
          );
          box.replaceChildren(done);
          resolve({ ok: true, auctionId: r.auctionId, joinedAs: r.name, organiser: preview.organiser, item: t.item, bid: state, tenderPage: page, note: `Joined in Mattering's window after the person confirmed the terms there and typed their limit and bid, which stay private. The bid is ${state === "sealed" ? "sealed" : "lodged, and Mattering seals it the moment bidding opens"}. The tender page shows the result in that browser.` });
        } catch (error) {
          busy(false);
          fail(`Mattering did not take it: ${error.message}`);
        }
      });
    });
  }
}
