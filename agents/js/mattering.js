// Mattering's MCP server, called from pages on mattering.ai itself (same origin, so no CORS),
// and where this browser keeps each party's token.
//
// A token acts for its party in one tender: it never leaves this site. It is kept in this
// browser's storage for mattering.ai, where the tender page (tender.html) finds it again.
// Nothing else is kept: no limit, no bid.

/**
 * Calls Mattering's MCP tools over plain JSON-RPC.
 */
export class Mattering {
  /** The MCP endpoint, next to this folder: https://mattering.ai/mcp when hosted. */
  static ENDPOINT = new URL("../../mcp", import.meta.url).href;

  /**
   * Call one tool.
   *
   * :param tool: The tool's name, such as start_auction.
   * :param args: Its arguments.
   * :return: A promise of its structured result.
   * :raises Error: With Mattering's own words when it refuses, or when it cannot be reached.
   */
  static async call(tool, args) {
    const response = await fetch(Mattering.ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name: tool, arguments: args } }),
    });
    if (!response.ok) throw new Error(`Mattering answered ${response.status}.`);
    const text = await response.text();
    // The answer comes as JSON, or as one server-sent event holding it.
    const json = JSON.parse(text.trimStart().startsWith("{") ? text : text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join(""));
    if (json.error) throw new Error(json.error.message || "Mattering refused the call.");
    const result = json.result || {};
    const words = (result.content || []).map((c) => c.text).join(" ").trim();
    if (result.isError) throw new Error(words || "Mattering refused the call.");
    return { ...(result.structuredContent || {}), words };
  }
}

/**
 * This browser's tokens for tenders on mattering.ai, by auction id.
 */
export class Tokens {
  static KEY = "mattering-tender-tokens";

  /** Every tender this browser takes part in, newest first. */
  static all() {
    try {
      const list = JSON.parse(localStorage.getItem(Tokens.KEY) || "[]");
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  /**
   * Keep a token.
   *
   * :param entry: { auctionId, token, role: "organiser" | "bidder", name, item, at }.
   */
  static keep(entry) {
    const list = Tokens.all().filter((e) => !(e.auctionId === entry.auctionId && e.role === entry.role && e.name === entry.name));
    list.unshift(entry);
    localStorage.setItem(Tokens.KEY, JSON.stringify(list.slice(0, 50)));
  }

  /** This browser's entries for one tender. */
  static of(auctionId) {
    return Tokens.all().filter((e) => e.auctionId === auctionId);
  }

  /** Forget this browser's entries for one tender. */
  static forget(auctionId) {
    localStorage.setItem(Tokens.KEY, JSON.stringify(Tokens.all().filter((e) => e.auctionId !== auctionId)));
  }
}

/** Where the tender page shows one tender. */
export const tenderPage = (auctionId) => new URL(`../tender.html#${auctionId}`, import.meta.url).href;

/** Make an element with text and an optional class. */
export function el(tag, text = "", className = "") {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (className) e.className = className;
  return e;
}

/** A whole number from a form field, or undefined when empty. */
export function wholeOf(value) {
  const v = String(value ?? "").replace(/[,\s£$€]/g, "");
  if (v === "") return undefined;
  return /^\d+$/.test(v) ? Number(v) : NaN;
}

/** An amount with its unit, such as £329,900 or 731 bps. */
export function money(amount, unit) {
  if (amount === null || amount === undefined) return "—";
  const n = Number(amount).toLocaleString("en-GB");
  return unit === "GBP" ? `£${n}` : unit === "USD" ? `$${n}` : unit === "EUR" ? `€${n}` : `${n} ${unit}`;
}
