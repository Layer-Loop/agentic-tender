# Agentic tender

A sealed tender for a housebuilder's materials package, run between builders' merchants' agents and settled in [Mattering](https://mattering.ai). It is an entry to the Open Agentic Web Challenge. Every firm, person and place is fictional.

## The idea

Companies' agents are public and findable. The deal happens between them, headless. People see it, and stay in control, inside their own company's systems.

- **Public:** each merchant's agent, found by its [A2A](https://a2a-protocol.org) agent card at `/.well-known/agent-card.json`, reachable over A2A and MCP. No public website takes part in the deal.
- **Headless:** Elmbrook Homes' procurement system reads each approved merchant's agent card, asks capacity, starts a sealed tender in Mattering and invites the merchants over A2A, with a key each merchant issued to Elmbrook. Each merchant's engine prices on its own rules, joins with a floor its people set, and seals one bid. Mattering refuses any bid below a merchant's floor, and the bids open together at a public clock.
- **Internal:** what people see is each company's own system. **Elmbrook procurement** (the buyer's) and **Halden order desk** (a merchant's). Each is shown openly as a demonstration; real ones sit behind sign-in.

## What is here

`packages/tender` holds the data and code that every merchant shares:

| File | What it is |
| --- | --- |
| `package.ts` | Elmbrook Homes' package LR2-PKG-41-80 for 40 homes: 23 lines and a call-off schedule of two plots a week for 20 weeks. Its fingerprint goes in the tender's term sheet. |
| `merchants.ts` | The rules each merchant's people set: its products for each line, list prices, costs, trade discounts on Elmbrook's account, margin floors, delivery, payment terms and capacity. |
| `pricing.ts` | The pricing engine. It works out the capacity check, the bid and the floor. It is deterministic and uses no model. |
| `engine.ts` | Takes an invitation through to a sealed bid. The customer is identified by how the call arrives, never by what the call says. The engine checks the terms against the package it holds, joins with its floor as the limit (so Mattering refuses anything lower), and answers a best-and-final round. It can also wait for the merchant's pricing team to set the floor and approve the bid. |
| `mattering-mcp.ts` | The engine's connection to Mattering's MCP server. |
| `desk.ts` | A merchant's tender desk. It records each invitation, what the engine did with it, and every request that reached the agent. The public view hides amounts until the tender is over and never shows the floor; the order desk's view shows the merchant's own people everything but the invitation code. |
| `server.ts` | A merchant's public agent: `/api/products`, `/api/capacity`, `/api/invitations` (customers only, with the key the merchant issued them), `/api/tenders`, MCP at `/mcp`, and A2A. It works on Node and on Cloudflare Workers. |
| `a2a.ts`, `a2a-client.ts` | The agent over A2A 1.0 (JSON-RPC binding): the agent card and `/a2a`, with three skills, `products`, `capacity` and `tender`. A tender is an A2A task: working while the merchant bids, completed with the result, rejected if it declines. No model on the merchant's side: free text is answered with what it accepts, never read as an instruction. The client is the buyer's side. |
| `desk-server.ts` | The order desk's API, for the merchant's own page only: the tenders as its people see them, the orders won, the agent traffic, and the pricing team's decisions. |
| `merchant-app.ts` | A merchant's whole server: its public agent, and its order desk where one is shown. |
| `buyer.ts` | A buyer's procurement desk, with no model: its approved suppliers (each found by its agent card, with the key it issued to the buyer), capacity asked of each supplier's agent over A2A, the ceiling (set by the head of procurement, approved by the commercial director above her limit, used for one tender only), and the tender: started in Mattering with the ceiling as a private reserve, each capable supplier invited over A2A and followed as an A2A task, the result and agreement record read back as the organiser. Every call it makes is logged as agent traffic. |
| `buyer-server.ts` | Elmbrook procurement's API, for its own page only. The assistant's view leaves out the ceiling's amount. |
| `llm-proxy.ts` | The model proxy a site pays for, so its people can use its assistant without a key. |

The sites, in `sites/`:

| Site | What it shows |
| --- | --- |
| `elmbrook` | **Elmbrook procurement**, the buyer's internal system and the entry's conforming site: the package, the approved suppliers and their agent cards, capacity from each supplier's agent, the ceiling and the commercial director's approval, the terms and a start the page confirms, the tender as it runs, the result, the agreement record and the opening's evidence, and the agent traffic. Its assistant runs on the challenge's runtime: it reads the package and suppliers, asks the suppliers' agents about capacity, asks a supplier's own MCP server what it stocks (after the visitor agrees), and starts the tender (irreversible: the page shows the terms and asks first). It cannot set, approve or see the ceiling. |
| `halden` | **Halden order desk**, its pricing and order team's screen: each invitation as it arrives, the engine's price and floor, the try below the floor that Mattering refuses, the result, the call-off schedule once won, and the agent traffic. Its "price the next tender yourself" switch lets a judge set Halden's floor and approve its bid, as its pricing manager. |
| `brannock` | Brannock & Vale: its agent only. The address answers with a pointer to its agent card. A merchant that connected its existing systems to an agent and changed nothing else. |
| `sorrel` | Sorrel Timber Distribution: its agent only. It supplies timber and sheet, not the whole package, and says so when asked. |

`worker/index.ts` is the hosted version: all four sites from one Cloudflare Worker, each on its own address under `demo.mattering.ai` and each in its own Durable Object, which keeps the site's tenders, settings and agent traffic and runs its tenders (an alarm checks back while one runs). The internal systems' pages are static assets (`npm run build:assets` gathers them into `dist/`). Elmbrook's server reaches each merchant's agent with an ordinary A2A request, handed to that merchant's Durable Object: the same request, key and code as over the internet. Agent files are served with `Access-Control-Allow-Origin: *`; the pages with a strict Content Security Policy.

`agents/` is **mattering_tender**, Mattering's shared agent network for sealed tenders, served at `https://mattering.ai/agents/` (network URL `https://mattering.ai/agents/mattering_tender`). Any agent site can list it as a partner: its reads (`how_tenders_work`, `read_invitation`) are shared with every site through the action bridge. Starting and joining a tender (`start_tender`, `join_tender`) open a window on mattering.ai. There, the person checks the terms and types every setting, any private reserve, their limit and their bid, and confirms. The calling assistant gets back only the tender's id, the invitations to send or whether the bid is sealed or lodged, and a link to the tender page. Never a token, reserve, limit or bid. The windows are shared only with the exact origins in `WRITERS` in `agents/bridge/bridge-actions.js`; to add a site, open an issue. The landing page offers the same forms directly, and `tender.html` follows each tender this browser started or joined, with the result and the opening's evidence. `npm run build:agents` builds the network from `agents/mattering_tender.hocon`, and `npx tsx scripts/copy-agents.ts ../mattering/public/agents` copies it into the website.

`tools/agentify-website` is the challenge's agentify skill and runtime, copied unchanged from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) under the Apache License 2.0, for Elmbrook procurement's assistant.

### Talk to a merchant's agent

```bash
curl -s https://halden.demo.mattering.ai/.well-known/agent-card.json
curl -s https://halden.demo.mattering.ai/a2a -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"SendMessage","params":{"message":{"messageId":"1","role":"ROLE_USER","parts":[{"data":{"skill":"capacity","packageId":"LR2-PKG-41-80"}}]}}}'
```

Invitations (`{"skill": "tender", "invite": "inv_…"}`) need the key the merchant issued to the customer, as `Authorization: Bearer`. An origin is only a browser's word, and a price on a customer's trade terms goes only to that customer.

## Run

```bash
npm install
npm test
npm run dev                    # Elmbrook procurement at http://localhost:8801, Halden's order desk at http://halden.localhost:8802; Brannock & Vale :8803 and Sorrel :8804, agents only
npx tsx scripts/dev-tender.ts  # Elmbrook's side without its screens, over A2A, with a real tender in hosted Mattering (about 45 s)
npm run tender:a2a             # the same, all in one process
npm run tender:live            # the engines alone against hosted mattering.ai/mcp
npm run dev:worker             # the hosted version on this computer (wrangler dev): http://elmbrook.localhost:8787, http://halden.localhost:8787, …
```

`npm run dev` makes up the keys each merchant issues to Elmbrook at every start, gives them to Elmbrook procurement, and writes them to `.dev-keys.json`, which git ignores; `dev-tender.ts` reads them. For the assistant's model, put `ANTHROPIC_API_KEY=…` in `.dev.vars` (git-ignored); without it, the chat asks for the visitor's own key. Turn on "Price the next tender yourself" in Halden's order desk before a tender to price Halden's bid by hand.

After changing `sites/elmbrook/public/elmbrook_procurement.hocon`, rebuild the network file with `npm run build:elmbrook` (`npm run check:elmbrook` checks it is up to date). To run the challenge's conformance check on the local site, from a checkout of [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web):

```bash
node conformance/check_site.mjs http://localhost:8801/ --local-site --scripted-only
```

## Deploy

The four addresses are custom domains on the Worker (`wrangler.jsonc`). Make the keys each merchant issues to Elmbrook, set them as secrets, delete the file, and set the model key:

```bash
npx tsx scripts/make-keys.ts
npx wrangler secret bulk .worker-secrets.json
rm .worker-secrets.json
npx wrangler secret put ANTHROPIC_API_KEY
npm run deploy
```

`make-keys.ts` prints nothing secret: Elmbrook holds the keys, each merchant only a hash of the key it issued. `npm run deploy` checks the network file is up to date, gathers the pages and deploys.
