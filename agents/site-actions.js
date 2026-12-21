// The page's own actions for its assistant, under the same names and words as the reads the
// bridge shares with other sites (bridge/bridge-actions.js). Starting and joining a tender
// are not actions here: on this page they are the page's own forms.
import { HOW_IT_WORKS, readInvitation } from "./bridge/bridge-actions.js";

export class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "how_tenders_work",
      description: "How a sealed tender in Mattering works, step by step, and what this network can and cannot do for the person. Changes nothing. Call it before explaining a tender or offering to start or join one.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => HOW_IT_WORKS,
    });
    actions.register({
      name: "read_invitation",
      description: "Read the terms of a sealed tender from an invitation (inv_…), without joining: the organiser, what is tendered, the range of bids, who wins, whether there is a reserve, and the term sheet. Changes nothing. Call it when the person has an invitation and asks what it is for.",
      effect: "read",
      inputSchema: { type: "object", properties: { invite: { type: "string", minLength: 12, maxLength: 84, description: "The invitation (starts inv_) the tender's organiser gave this bidder." } }, required: ["invite"], additionalProperties: false },
      execute: ({ invite }) => readInvitation(invite),
    });
  }
}

export const registerActions = SiteActions.registerActions;
