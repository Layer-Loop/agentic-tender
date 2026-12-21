/**
 * Sorrel Timber Distribution: a national specialist in timber and sheet materials. It can
 * supply part of a housebuilder's package, not all of it, and says so when asked. No pages:
 * the address is its agent (agent card, A2A, MCP).
 */
import { LARKFIELD_RISE_2, SORREL, merchantApp, type DeskStore, type MerchantEnv } from "../../packages/tender/src/index.ts";

export const sorrelApp = (env: MerchantEnv, host: { store?: DeskStore; runLater?: (w: Promise<unknown>) => void } = {}) =>
  merchantApp({ rules: SORREL, description: "Sorrel Timber Distribution is a national specialist in structural timber and sheet materials.", packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], orderDesk: false }, env, host);
