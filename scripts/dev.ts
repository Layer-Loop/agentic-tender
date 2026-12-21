/**
 * The merchants on this machine, each on its own host name and port, as they will be hosted:
 *   Halden           http://halden.localhost:8802     its order desk, and its agent
 *   Brannock & Vale  http://brannock.localhost:8803   its agent only
 *   Sorrel           http://sorrel.localhost:8804     its agent only
 *
 *   npm run dev
 *
 * The keys each merchant issues to Elmbrook's buying system are made up at each start and
 * written to .dev-keys.json (git-ignored), where scripts/dev-tender.ts reads them to run
 * Elmbrook's side.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { hashKey } from "../packages/tender/src/index.ts";
import { haldenApp } from "../sites/halden/app.ts";
import { brannockApp } from "../sites/brannock/app.ts";
import { sorrelApp } from "../sites/sorrel/app.ts";

const ROOT = resolve(import.meta.dirname, "..");
const MCP_URL = process.env.MCP_URL;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png" };

async function serveStatic(dir: string, url: URL): Promise<Response> {
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(dir, path));
  if (!file.startsWith(dir)) return new Response("Not found", { status: 404 });
  try {
    return new Response(await readFile(file), { headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" } });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

function listen(port: number, origin: string, app: (r: Request) => Promise<Response | undefined>, dir?: string) {
  createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(new URL(req.url ?? "/", origin), { method: req.method!, headers, ...(chunks.length && req.method !== "GET" && req.method !== "HEAD" ? { body: Buffer.concat(chunks) } : {}) });
    let response: Response;
    try {
      response = (await app(request)) ?? (dir ? await serveStatic(dir, new URL(request.url)) : new Response("Not found", { status: 404 }));
    } catch (error) {
      console.error(error);
      response = new Response("Server error", { status: 500 });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    res.end();
  }).listen(port, "127.0.0.1", () => console.log(`${origin}${dir ? `  (${dir.replace(ROOT + "/", "")})` : "  (agent only)"}`));
}

const sites = [
  { id: "halden", port: 8802, make: haldenApp, dir: join(ROOT, "sites/halden/public") },
  { id: "brannock", port: 8803, make: brannockApp },
  { id: "sorrel", port: 8804, make: sorrelApp },
] as const;

const keys: Record<string, { origin: string; key: string }> = {};
for (const s of sites) {
  const origin = `http://${s.id}.localhost:${s.port}`;
  const key = `${s.id}_dev_${randomBytes(16).toString("hex")}`;
  keys[s.id] = { origin, key };
  const app = s.make({ SITE_ORIGIN: origin, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(key)}`, ...(MCP_URL ? { MCP_URL } : {}) });
  listen(s.port, origin, (r) => app.fetch(r), "dir" in s ? s.dir : undefined);
}
await writeFile(join(ROOT, ".dev-keys.json"), JSON.stringify(keys, null, 2) + "\n", { mode: 0o600 });
console.log("Keys issued to Elmbrook for this run: .dev-keys.json (git-ignored). Run Elmbrook's side: npx tsx scripts/dev-tender.ts");
