/**
 * Copies the mattering_tender network (agents/) into the website's public/agents/, which
 * mattering.ai serves at https://mattering.ai/agents/. The network source (.hocon) stays here.
 *
 *   npx tsx scripts/copy-agents.ts ../mattering/public/agents
 */
import { cp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const target = process.argv[2];
if (!target) throw new Error("Give the website's public/agents folder.");
const ROOT = resolve(import.meta.dirname, "..");
await rm(target, { recursive: true, force: true });
await cp(join(ROOT, "agents"), target, { recursive: true, filter: (src) => !src.endsWith(".hocon") });
console.log(`Copied agents/ to ${target}`);
