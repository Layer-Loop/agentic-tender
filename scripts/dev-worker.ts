/**
 * The hosted Worker on this computer (wrangler dev), at http://<site>.localhost:8787, with keys made
 * up for this run only and passed as variables. wrangler dev reads ANTHROPIC_API_KEY from .dev.vars.
 *
 *   npm run dev:worker
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { hashKey } from "../packages/tender/src/index.ts";

const merchants = ["halden", "brannock", "sorrel"] as const;
const keys = Object.fromEntries(merchants.map((m) => [m, `${m}_dev_${randomBytes(16).toString("hex")}`]));
const vars = [`ELMBROOK_SUPPLIER_KEYS:${merchants.map((m) => `${m}=${keys[m]}`).join(",")}`, ...merchants.map((m) => `${m.toUpperCase()}_CUSTOMER_KEYS:elmbrook-homes=${hashKey(keys[m]!)}`)];
// wrangler dev answers every request as the first route's host, so the sites run from a copy of
// the config without routes, kept beside it (git-ignored) so its paths still resolve.
const ROOT = resolve(import.meta.dirname, "..");
const config = JSON.parse(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
delete config.routes;
writeFileSync(join(ROOT, ".wrangler-dev.json"), JSON.stringify(config, null, 2));
console.log("Elmbrook procurement: http://elmbrook.localhost:8787  Halden order desk: http://halden.localhost:8787");
const child = spawn("npx", ["wrangler", "dev", "--config", ".wrangler-dev.json", "--port", "8787", ...vars.flatMap((v) => ["--var", v])], { stdio: "inherit" });
child.on("exit", (code) => process.exit(code ?? 0));
