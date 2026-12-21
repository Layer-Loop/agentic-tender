/**
 * Gathers the internal systems' pages into dist/, one folder per site, for the hosted
 * Worker's static assets (wrangler.jsonc). The network source (.hocon) stays out.
 *
 *   npm run build:assets
 */
import { cp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
await rm(join(ROOT, "dist"), { recursive: true, force: true });
for (const site of ["elmbrook", "halden"]) {
  await cp(join(ROOT, "sites", site, "public"), join(ROOT, "dist", site), { recursive: true, filter: (src) => !src.endsWith(".hocon") });
}
console.log("dist/: elmbrook, halden");
