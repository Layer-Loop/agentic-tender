/**
 * The model proxy a site pays for its visitors' chats with (the runtime's
 * "publisher-funded router"): OpenAI's chat format in, the site's own key added
 * on the server, Anthropic's OpenAI-compatible endpoint out. Visitors need no
 * key; anyone can reach the URL, so the proxy keeps its own limits: one model,
 * its own max_tokens, a request size limit, a rate per visitor and a daily cap.
 *
 *   GET  {base}/models
 *   POST {base}/chat/completions
 */
export interface ProxyOptions {
  /** Where the proxy is mounted, e.g. "/llm/v1". */
  base: string;
  /** The site's provider key: a server secret. With none, the proxy says the site's model is not set up. */
  apiKey?: string;
  /** The provider's OpenAI-compatible endpoint. */
  upstream?: string;
  /** The only model the proxy serves: the network's model. */
  model: string;
  /** Pages allowed to call it. */
  origins: string[];
  maxTokens?: number;
  maxBodyBytes?: number;
  /** Requests a visitor (by IP) may make per minute, and the site in a day. */
  perMinute?: number;
  perDay?: number;
  /** Where the counts are kept: memory in Node; a Durable Object or KV when hosted. */
  counter?: (key: string, windowMs: number) => Promise<number>;
  fetch?: typeof fetch;
  now?: () => number;
}

const ANTHROPIC_OPENAI = "https://api.anthropic.com/v1";
const OUT_OF_ALLOWANCE = "Today's free allowance on this site is used up. To keep going, add your own key in ⚙ AI model settings.";

/** A fixed-window counter in memory: counts this call and returns the total in the window. */
export function memoryCounter(now: () => number = Date.now) {
  const windows = new Map<string, { start: number; n: number }>();
  return async (key: string, windowMs: number) => {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      windows.set(key, { start: t - (t % windowMs), n: 1 });
      return 1;
    }
    return ++w.n;
  };
}

export function llmProxy(options: ProxyOptions) {
  const counter = options.counter ?? memoryCounter(options.now);
  const upstream = options.upstream ?? ANTHROPIC_OPENAI;
  const doFetch = options.fetch ?? fetch;
  const cors = (request: Request): Record<string, string> => {
    const origin = request.headers.get("origin");
    return origin && options.origins.includes(origin) ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "origin" } : { vary: "origin" };
  };
  const text = (status: number, message: string, headers: Record<string, string>) => new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });

  return async function handle(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(`${options.base}/`)) return undefined;
    const sub = url.pathname.slice(options.base.length);
    const headers = cors(request);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (sub === "/models" && request.method === "GET") return new Response(JSON.stringify({ object: "list", data: [{ id: options.model, object: "model", owned_by: "site" }] }), { headers: { "content-type": "application/json", ...headers } });
    if (sub !== "/chat/completions" || request.method !== "POST") return text(404, "Not found.", headers);
    // Only pages of the site's own family call it from a browser. Scripts can still lie about the origin: the limits below hold anyway.
    if (!headers["access-control-allow-origin"]) return text(403, "This model proxy serves this site's pages only.", headers);
    if (!options.apiKey) return text(503, "This site's model is not set up yet. Add your own key in ⚙ AI model settings.", headers);

    const raw = await request.text();
    if (raw.length > (options.maxBodyBytes ?? 200_000)) return text(413, "That conversation is too long for this site's free model. Start a new chat, or add your own key in ⚙ AI model settings.", headers);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return text(400, "The request was not JSON.", headers);
    }
    if (body.model !== options.model) return text(400, `This site's free model is ${options.model}; for another, add your own key in ⚙ AI model settings.`, headers);

    const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    if ((await counter(`ip:${ip}`, 60_000)) > (options.perMinute ?? 20)) return text(429, "Too many messages in a minute. Wait a moment and try again.", headers);
    if ((await counter("day", 86_400_000)) > (options.perDay ?? 2_000)) return text(429, OUT_OF_ALLOWANCE, headers);

    // Only what the provider needs; the proxy's own token limit; never a header from the browser.
    const forwarded: Record<string, unknown> = { model: options.model, messages: body.messages, max_tokens: options.maxTokens ?? 2_048, stream: body.stream === true };
    for (const k of ["tools", "tool_choice", "temperature"]) if (body[k] !== undefined) forwarded[k] = body[k];
    let reply: Response;
    try {
      reply = await doFetch(`${upstream}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${options.apiKey}` }, body: JSON.stringify(forwarded) });
    } catch {
      return text(502, "The site's model provider could not be reached. Try again in a moment.", headers);
    }
    if (!reply.ok) {
      const status = reply.status === 429 ? 429 : 502;
      return text(status, status === 429 ? "The site's model is busy. Try again in a moment, or add your own key in ⚙ AI model settings." : `The site's model provider answered ${reply.status}. Try again in a moment.`, headers);
    }
    const out = new Headers({ "content-type": reply.headers.get("content-type") ?? "text/event-stream", "cache-control": "no-store", ...headers });
    return new Response(reply.body, { status: 200, headers: out });
  };
}
