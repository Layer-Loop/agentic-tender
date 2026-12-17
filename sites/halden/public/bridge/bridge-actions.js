// The reads Halden shares with other agent sites, through its action bridge. When another
// site's assistant asks Halden's network, the bridge runs these in a hidden frame on
// Halden's origin, with Halden's own code, calling Halden's server. Nothing here reads a
// page or anything one visitor did. Halden shares no write: invitations come to its server
// from the customer's own server, with a key Halden issued (see the README).
import { HaldenPage } from "../js/halden.js";
import { SiteActions } from "../site-actions.js";

/** A fresh page object, as a fresh page would have; its API calls go to Halden's server. */
const page = new HaldenPage(new URL("../", import.meta.url).href);

/** The sites allowed to ask about a package's capacity: Halden's customers' sites. */
const CUSTOMERS = ["https://elmbrook.demo.mattering.ai"];

/** Every site, for reads that return only what Halden's public page shows. */
const EVERY_SITE = ["*"];

export function registerActions(actions) {
  actions.register({ ...SiteActions.products(), availability: "bridge", callerOrigins: EVERY_SITE, execute: () => page.listProducts() });
  actions.register({ ...SiteActions.capacity(), availability: "bridge", callerOrigins: CUSTOMERS, execute: (args) => page.checkCapacity(args.packageId) });
  actions.register({ ...SiteActions.siteFacts(), availability: "bridge", callerOrigins: EVERY_SITE, execute: () => ({ ok: true, ...page.getState().facts }) });
}
