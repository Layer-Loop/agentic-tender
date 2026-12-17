/**
 * The sites on this machine, each on its own host name and port, as they will be hosted:
 *   Halden   http://halden.localhost:8802
 *
 *   npm run dev
 *
 * Reads .dev.vars (ANTHROPIC_API_KEY=…, git-ignored) for the model proxy. Without it the
 * sites run, and the chat asks visitors for their own key. A key Halden issues to Elmbrook
 * is made up at each start and printed as a hash only.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { hashKey } from "../packages/tender/src/index.ts";
import { haldenApp } from "../sites/halden/app.ts";

const ROOT = resolve(import.meta.dirname, "..");
const vars: Record<string, string> = {};
if (existsSync(join(ROOT, ".dev.vars"))) {
  for (const line of readFileSync(join(ROOT, ".dev.vars"), "utf8").split("\n")) {
    const m = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) vars[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
}

const ELMBROOK = "http://elmbrook.localhost:8801";
const HALDEN = "http://halden.localhost:8802";
/** The key Halden issues to Elmbrook's buying system, for this run only. */
export const ELMBROOK_KEY_AT_HALDEN = `hk_dev_${randomBytes(16).toString("hex")}`;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8" };
/** The public files other sites read: CORS for anyone (bundle_and_hosting.md, "Static hosting"). */
const PUBLIC = /^\/(agent-manifest\.json|[a-z_]+\.network\.json|links\.json|agent-mcp\.json|\.well-known\/nsdeploy(-agent)?\.json)$/;

/** The hosted addresses, and where each runs on this machine: the manifests name the hosted ones. */
const LOCAL: Record<string, string> = { "https://elmbrook.demo.mattering.ai": ELMBROOK, "https://halden.demo.mattering.ai": HALDEN };
const localised = (text: string) => Object.entries(LOCAL).reduce((t, [hosted, local]) => t.replaceAll(hosted, local), text);

async function serveStatic(dir: string, url: URL): Promise<Response> {
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith("/")) path += "index.html";
  const file = normalize(join(dir, path));
  if (!file.startsWith(dir) || file.endsWith(".hocon")) return new Response("Not found", { status: 404 });
  try {
    // The manifest and the bridge's caller list name the hosted sites; here they run on localhost.
    const body = path === "/agent-manifest.json" || path === "/bridge/bridge-actions.js" ? localised(await readFile(file, "utf8")) : await readFile(file);
    const headers: Record<string, string> = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" };
    if (PUBLIC.test(path)) headers["access-control-allow-origin"] = "*";
    if (path === "/runtime/sandbox-worker.js") headers["content-security-policy"] = "default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'";
    return new Response(body, { headers });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}

function listen(port: number, origin: string, dir: string, app: (r: Request) => Promise<Response | undefined>) {
  createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    headers.set("x-forwarded-for", req.socket.remoteAddress ?? "local");
    const request = new Request(new URL(req.url ?? "/", origin), { method: req.method!, headers, ...(chunks.length && req.method !== "GET" && req.method !== "HEAD" ? { body: Buffer.concat(chunks) } : {}) });
    let response: Response;
    try {
      response = (await app(request)) ?? (await serveStatic(dir, new URL(request.url)));
    } catch (error) {
      console.error(error);
      response = new Response("Server error", { status: 500 });
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    }
    res.end();
  }).listen(port, "127.0.0.1", () => console.log(`${origin}  (${dir.replace(ROOT + "/", "")})`));
}

const halden = haldenApp({ SITE_ORIGIN: HALDEN, CUSTOMER_ORIGINS: ELMBROOK, CUSTOMER_KEYS: `elmbrook-homes=${hashKey(ELMBROOK_KEY_AT_HALDEN)}`, ...(vars.ANTHROPIC_API_KEY ? { ANTHROPIC_API_KEY: vars.ANTHROPIC_API_KEY } : {}), ...(vars.MCP_URL ? { MCP_URL: vars.MCP_URL } : {}) });
listen(8802, HALDEN, join(ROOT, "sites/halden/public"), (r) => halden.fetch(r));
console.log(vars.ANTHROPIC_API_KEY ? "Model proxy: on, with the key in .dev.vars." : "Model proxy: no key in .dev.vars, so the chat asks for the visitor's own.");
