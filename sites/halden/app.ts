/**
 * Halden Builders Merchants: its public agent (agent card, A2A, MCP) and its order desk,
 * the internal screen its pricing and order team works in (public/, served beside it: by
 * Node locally, scripts/dev.ts; by Workers assets when hosted).
 */
import { HALDEN, LARKFIELD_RISE_2, merchantApp, type DeskStore, type MerchantEnv } from "../../packages/tender/src/index.ts";

export type HaldenEnv = MerchantEnv;

export const haldenApp = (env: MerchantEnv, host: { store?: DeskStore; runLater?: (w: Promise<unknown>) => void } = {}) =>
  merchantApp({ rules: HALDEN, description: "Halden Builders Merchants is a national builders' merchant supplying housebuilders from four regional distribution centres.", packages: [{ customer: "elmbrook-homes", pkg: LARKFIELD_RISE_2 }], orderDesk: true }, env, host);
