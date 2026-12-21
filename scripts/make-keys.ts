/**
 * Makes the keys each merchant issues to Elmbrook's buying system, for the hosted entry, and
 * writes the four Worker secrets to .worker-secrets.json (git-ignored, mode 600):
 *   ELMBROOK_SUPPLIER_KEYS   the keys, which Elmbrook holds
 *   HALDEN_CUSTOMER_KEYS, BRANNOCK_CUSTOMER_KEYS, SORREL_CUSTOMER_KEYS   each merchant's hash of its key
 * Nothing is printed. Set them with:
 *   npx wrangler secret bulk .worker-secrets.json
 * then delete the file. ANTHROPIC_API_KEY is set on its own: npx wrangler secret put ANTHROPIC_API_KEY
 *
 *   npx tsx scripts/make-keys.ts
 */
import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { hashKey } from "../packages/tender/src/index.ts";

const ROOT = resolve(import.meta.dirname, "..");
const merchants = ["halden", "brannock", "sorrel"] as const;
const keys = Object.fromEntries(merchants.map((m) => [m, `${m}_${randomBytes(24).toString("hex")}`]));
const secrets: Record<string, string> = { ELMBROOK_SUPPLIER_KEYS: merchants.map((m) => `${m}=${keys[m]}`).join(",") };
for (const m of merchants) secrets[`${m.toUpperCase()}_CUSTOMER_KEYS`] = `elmbrook-homes=${hashKey(keys[m]!)}`;
const file = join(ROOT, ".worker-secrets.json");
await writeFile(file, JSON.stringify(secrets, null, 2) + "\n", { mode: 0o600 });
console.log(`Wrote ${Object.keys(secrets).length} secrets to .worker-secrets.json. Set them with: npx wrangler secret bulk .worker-secrets.json, then delete the file.`);
