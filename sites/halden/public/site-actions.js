// Registers Halden's page operations with the agent runtime. agent-manifest.json loads this
// module through "actions.module"; only the names in "actions.agentTools" become tools,
// called website_<name>. Each wraps a method of App.page: no business rules here.
import { App } from "./js/halden.js";

/** The package reference's shape, so the model cannot pass free text. */
const PACKAGE_ID = { type: "string", minLength: 1, maxLength: 40, description: "The customer's package reference, such as LR2-PKG-41-80." };

export class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.products());
    actions.register(SiteActions.capacity());
    actions.register(SiteActions.recentTenders());
    actions.register(SiteActions.siteFacts());
  }

  static products() {
    return {
      name: "products",
      description: "Read the products Halden stocks for housebuilding: name, category, unit, list price in GBP before any trade discount, and SKU. Call it before answering about what Halden stocks or its list prices. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.listProducts(),
    };
  }

  static capacity() {
    return {
      name: "capacity",
      description: "Check whether Halden can supply the whole of a customer's package on its call-off schedule: lines it cannot supply, categories short of weekly capacity, and lead time. No prices. Call it when asked whether Halden can supply a package, with the reference the visitor gave. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: { packageId: PACKAGE_ID }, required: ["packageId"], additionalProperties: false },
      execute: (args) => App.page.checkCapacity(args.packageId),
    };
  }

  static recentTenders() {
    return {
      name: "recent_tenders",
      description: "Read the tenders Halden has been invited to, newest first: the customer, the package, where it stands (pricing, bid sealed, won, not won, declined, with the reason) and each step. Amounts appear only once a tender is over. Call it before answering about Halden's tenders or bids. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.recentTenders(),
    };
  }

  static siteFacts() {
    return {
      name: "site_facts",
      description: "Read Halden's company facts from this page: who it is, its regions and distribution centres, how its trade desk and tenders work, how another company's agent reaches Halden's agent, and what this site cannot do. Call it before answering about Halden itself. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ ok: true, ...App.page.getState().facts }),
    };
  }
}

export const registerActions = SiteActions.registerActions;
