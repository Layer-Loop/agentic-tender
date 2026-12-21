/**
 * Brannock & Vale: a national merchant that connected its existing systems to an agent and
 * changed nothing else. No pages: the address is its agent (agent card, A2A, MCP).
 */
import { BRANNOCK_VALE, LARKFIELD_RISE_2, merchantApp, type DeskStore, type MerchantEnv } from "../../packages/tender/src/index.ts";

export const brannockApp = (env: MerchantEnv, host: { store?: DeskStore; runLater?: (w: Promise<unknown>) => void } = {}) =>
  merchantApp({ rules: BRANNOCK_VALE, description: "Brannock & Vale is a national builders' merchant with around 400 branches.", packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], orderDesk: false }, env, host);
