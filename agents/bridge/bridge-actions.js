// What mattering_tender shares with other agent sites, through its action bridge. The build
// names this file in bridge/agent-manifest.json.
//
// Reads run in a hidden frame on mattering.ai and are shared with every site: they return
// only what anyone may know (how a sealed tender works) or what the holder of an invitation
// may read (its terms). The two writes, starting a tender and joining one, open a window on
// mattering.ai, where the person types every setting, the reserve, their limit and their bid,
// and confirms there; they are shared only with the sites listed in WRITERS.
import { Mattering, el } from "../js/mattering.js";
import { StartForm, JoinForm, WINDOWS, sheetLines } from "../js/forms.js";

/**
 * Sites whose assistants may open the start and join windows, as exact origins. Never "*".
 * Another site may be added on request: see README.md.
 */
export const WRITERS = [
  "https://elmbrook.demo.mattering.ai",
];

/** Every site, for the reads, which return nothing private. */
const EVERY_SITE = ["*"];

const INVITE = { type: "string", minLength: 12, maxLength: 84, description: "The invitation (starts inv_) the tender's organiser gave this bidder." };

/** How a sealed tender in Mattering works, for an assistant to answer from. */
export const HOW_IT_WORKS = {
  what: "Mattering runs sealed tenders (sealed-bid auctions) between organisations' agents: one organiser, who does not bid, and two or more invited bidders. Demonstration environment: not legally binding, and no payment is made or arranged.",
  steps: [
    "The organiser starts the tender in Mattering with its terms: what is tendered, the range of bids allowed, whether the lowest or highest bid wins, how many bidders, how long bidding stays open, and optionally a private reserve and a term sheet. Terms cannot change once it starts.",
    "Each bidder joins with its own invitation (inv_…), reads the terms, and gives its limit and its one bid. Mattering refuses a bid beyond the bidder's own limit.",
    "Bidding opens once every invited bidder has joined, or when the organiser opens it with at least two. A bid given on joining is sealed for the bidder the moment bidding opens.",
    "Nobody, the organiser included, can read a bid until bidding closes and a public clock (drand) releases them all together.",
    "The best bid wins: the lowest where the organiser is buying, the highest where it is selling. With a reserve, there is no winner unless the best bid is within it; a private reserve's amount is never shown to bidders.",
    "The organiser sees every bid; each bidder sees the winning bid and its own. The result comes with a receipt anyone can check against the public log, and a signed agreement record for the organiser and the winner.",
  ],
  through_this_network: "An assistant cannot start or join a tender in the chat: every setting, the reserve, each limit and each bid is the person's, so start_tender and join_tender open a window on mattering.ai where the person types them and confirms. The chat gets back only the tender's id, the invitations to send (organiser) or whether the bid is sealed (bidder), and a link to the tender page, which shows the result in the person's own browser.",
  bidding_windows_seconds: WINDOWS,
  limits: { bidders: "2 to 10", joinWithin: "30 minutes after the tender starts, or it expires" },
  more: "https://mattering.ai/how-it-works.html",
};

/** Whether a string looks like an invitation. */
export const isInvite = (s) => typeof s === "string" && /^inv_[A-Za-z0-9_-]{8,80}$/.test(s);

/** An invitation's terms, read without joining. */
export async function readInvitation(invite) {
  if (!isInvite(invite)) return { ok: false, reason: "That is not an invitation: one starts inv_." };
  const r = await Mattering.call("join_auction", { invite });
  const t = r.terms;
  return {
    organiser: r.organiser,
    item: t.item,
    unit: t.unit,
    bidsFrom: t.minBid,
    bidsTo: t.maxBid,
    winner: t.rule === "lowest-bid" ? "the lowest bid" : "the highest bid",
    reserve: t.reserveVisibility === "private" ? "private: the organiser has one, its amount is never shown" : t.reserve !== undefined ? t.reserve : "none",
    terms: Object.fromEntries(sheetLines(t)),
    joined: false,
  };
}

/** Fill a window on mattering.ai: the site's styles, and a header saying whose window it is. */
function windowShell(title) {
  document.title = `${title} · Mattering`;
  for (const href of ["../styles.css"]) {
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL(href, import.meta.url).href;
    document.head.append(sheet);
  }
  const header = el("header", "", "bar");
  header.append(el("span", "Mattering", "brand"), el("span", "Sealed tenders between agents · demonstration", "tag"));
  const main = el("main", "", "window");
  document.body.replaceChildren(header, main);
  return main;
}

const hostOf = (origin) => {
  try {
    return new URL(origin).host;
  } catch {
    return "another site";
  }
};

class BridgeActions {
  static registerActions(actions) {
    actions.register({
      name: "how_tenders_work",
      description: "How a sealed tender in Mattering works, step by step, and what this network can and cannot do for the person. Changes nothing. Call it before explaining a tender or offering to start or join one.",
      effect: "read",
      availability: "bridge",
      callerOrigins: EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => HOW_IT_WORKS,
    });
    actions.register({
      name: "read_invitation",
      description: "Read the terms of a sealed tender from an invitation (inv_…), without joining: the organiser, what is tendered, the range of bids, who wins, whether there is a reserve, and the term sheet. Changes nothing. Call it when the person has an invitation and asks what it is for.",
      effect: "read",
      availability: "bridge",
      callerOrigins: EVERY_SITE,
      inputSchema: { type: "object", properties: { invite: INVITE }, required: ["invite"], additionalProperties: false },
      execute: ({ invite }) => readInvitation(invite),
    });
    actions.register({
      name: "start_tender",
      description: "Start a sealed tender in Mattering, as its organiser, only when the person asks. Pass what the person already said, if anything (each is optional, and the person can change it): never invent one, and never ask for or pass a reserve. A window opens on mattering.ai where the person checks every setting, may set a private reserve, and confirms. It returns once they confirm or cancel there: the tender's id, one invitation per bidder for the person to send to each, and the tender page's link. Never the organiser's token or the reserve.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: WRITERS,
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          item: { type: "string", maxLength: 200, description: "What is tendered, in one line, as the person said it." },
          organisation: { type: "string", maxLength: 80, description: "The person's organisation, if they said it." },
          rule: { type: "string", enum: ["lowest-bid", "highest-bid"], description: "lowest-bid when the person is buying, highest-bid when selling." },
          unit: { type: "string", maxLength: 12, description: "The currency or unit of the bids, such as GBP." },
          minBid: { type: "integer", minimum: 0, description: "The lowest bid allowed, if the person said it." },
          maxBid: { type: "integer", minimum: 1, description: "The highest bid allowed, if the person said it." },
          bidders: { type: "integer", minimum: 2, maximum: 10, description: "How many bidders to invite." },
          biddingSeconds: { type: "integer", enum: WINDOWS, description: "How long bidding stays open." },
          terms: {
            type: "object",
            additionalProperties: false,
            description: "Terms every bid is for, only as the person gave them.",
            properties: { specification: { type: "string", maxLength: 500 }, delivery: { type: "string", maxLength: 500 }, payment: { type: "string", maxLength: 500 }, priceCovers: { type: "string", maxLength: 500 } },
          },
        },
      },
      execute: (args, context) => StartForm.show(windowShell("Start a sealed tender"), args, hostOf(context?.callerOrigin)),
    });
    actions.register({
      name: "join_tender",
      description: "Join a sealed tender as a bidder with the invitation (inv_…) its organiser gave, only when the person asks. A window opens on mattering.ai showing the terms, where the person confirms them and types their own limit and bid, which never come back to the chat: never ask for them. It returns once they confirm or cancel there: the tender's id, whether the bid is already sealed or lodged (Mattering seals it when bidding opens), and the tender page's link.",
      effect: "irreversible",
      availability: "bridge",
      callerOrigins: WRITERS,
      confirmsInWindow: true,
      inputSchema: { type: "object", properties: { invite: INVITE, organisation: { type: "string", maxLength: 80, description: "The person's organisation, if they said it." } }, required: ["invite"], additionalProperties: false },
      execute: (args, context) => !isInvite(args.invite) ? { ok: false, reason: "That is not an invitation: one starts inv_." } : JoinForm.show(windowShell("Join a sealed tender"), args.invite, hostOf(context?.callerOrigin), args.organisation ?? ""),
    });
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
