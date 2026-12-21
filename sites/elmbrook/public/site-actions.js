// Registers Elmbrook procurement's page operations with the agent runtime. agent-manifest.json
// loads this module through "actions.module"; only the names in "actions.agentTools" become
// tools, called website_<name>. Each wraps a method of App.page: no business rules here.
// There is no ceiling action: the head of procurement sets the ceiling on the page, and the
// commercial director approves it there. The model never chooses, changes or sees it.
import { App } from "./js/procurement.js";

export class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.procurementState());
    actions.register(SiteActions.checkCapacity());
    actions.register(SiteActions.startTender());
  }

  static procurementState() {
    return {
      name: "procurement_state",
      description: "Read Elmbrook's procurement state: the package (Larkfield Rise phase 2, plots 41 to 80), the approved suppliers with their agent cards and capacity answers, whether the ceiling is set and approved (never its amount), what still stands before the tender can start, and each tender with its suppliers' progress, result and agreement record. Call it first in any turn about the package, suppliers or the tender. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.procurementState(),
    };
  }

  static checkCapacity() {
    return {
      name: "check_capacity",
      description: "Ask each approved supplier's agent, from Elmbrook's own server over A2A, whether it can supply the whole package on its call-off schedule. Returns each supplier's answer: whether it can supply it all, lines it cannot supply, categories short of capacity, and lead time. Only suppliers that can supply it all are invited. Changes nothing; can be run again.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.checkCapacity(),
    };
  }

  static startTender() {
    return {
      name: "start_tender",
      description: "Start the sealed tender for the package in Mattering: lowest bid wins, Elmbrook's approved ceiling as a private reserve, and each supplier that can supply the whole package invited over A2A. Only when procurement_state shows ready.ok true, and only when the user asks to start it. The browser shows the terms and asks the user to confirm. Returns the tender's id and the suppliers invited; then call procurement_state to follow it.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["biddingSeconds"],
        properties: {
          biddingSeconds: { type: "integer", enum: [60, 120, 300], description: "How long bids may be sealed, in seconds: 60 unless the user asked for longer." },
        },
      },
      execute: (args) => App.page.startTender(args, "Nadia, head of procurement, through the assistant"),
    };
  }
}

export const registerActions = SiteActions.registerActions;
