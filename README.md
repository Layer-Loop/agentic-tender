# Agentic tender

A sealed tender for a housebuilder's materials package, run between builders' merchants' agents and settled in [Mattering](https://mattering.ai). It is an entry to the Open Agentic Web Challenge. Every firm, person and place is fictional.

## What is here so far

`packages/tender` holds the data and code that every site in the entry shares:

| File | What it is |
| --- | --- |
| `package.ts` | Elmbrook Homes' package LR2-PKG-41-80 for 40 homes: 23 lines and a call-off schedule of two plots a week for 20 weeks. Its fingerprint goes in the tender's term sheet. |
| `merchants.ts` | The rules each merchant's people set: its products for each line, list prices, costs, trade discounts on Elmbrook's account, margin floors, delivery, payment terms and capacity. |
| `pricing.ts` | The pricing engine. It works out the capacity check, the bid and the floor. It is deterministic and uses no model. |
| `engine.ts` | Takes an invitation through to a sealed bid. The customer is identified by how the call arrives, never by what the call says. The engine checks the terms against the package it holds, joins with its floor as the limit (so Mattering refuses anything lower), and answers a best-and-final round. |
| `mattering-mcp.ts` | The engine's connection to Mattering's MCP server. |

| `desk.ts` | A merchant's tender desk. It records each invitation and what the engine did with it. Anyone may see this, but amounts stay hidden until the tender is over, and the floor and the invitation code are never shown. |
| `server.ts` | A merchant's server: `/api/products`, `/api/capacity`, `/api/invitations` (customers only, with the key the merchant issued them), `/api/tenders`, an MCP server at `/mcp` with the same tools, and an A2A agent (see below). It works on Node and on Cloudflare Workers. |
| `a2a.ts`, `a2a-client.ts` | A merchant's trade desk over A2A 1.0 (JSON-RPC binding): the agent card at `/.well-known/agent-card.json` and the endpoint at `/a2a`, with three skills, `products`, `capacity` and `tender`. A tender is an A2A task: working while the merchant bids, completed with the result, rejected if it declines. The desk runs no model and takes structured requests only: free text is answered with what it accepts, never read as an instruction. The client is the buyer's side. |
| `llm-proxy.ts` | The model proxy each site pays for, so visitors chat without a key. It has its own limits: one model, its own `max_tokens`, a per-visitor rate and a daily cap. |

`sites/halden` is Halden Builders Merchants, the entry's conforming open agentic website. It has:

- a static site in `public/`, with the runtime from `tools/agentify-website`;
- the trade agent's network, `halden_trade_agent.hocon`;
- the page's own actions, plus the reads it shares with other agent sites through `bridge/`;
- an activity panel;
- `app.ts`, its server.

`tools/agentify-website` is the challenge's agentify skill and runtime, copied unchanged from [cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web) under the Apache License 2.0.

### How an invitation reaches a merchant

Elmbrook's buying system starts the tender in Mattering. It then sends each merchant its own invitation, server to server, with a key that merchant issued to Elmbrook. The merchant's engine does the rest without a model:

- it reads the terms from Mattering, not from the message;
- it checks them against the package it holds for Elmbrook;
- it prices the package and joins with its floor as the limit;
- it seals one bid.

Invitations are not passed through the agents or through a site's origin. An origin is only a browser's word, and a price on a customer's trade terms should go only to that customer.

## Run

```bash
npm install
npm test
npm run tender:live   # the whole tender against hosted mattering.ai/mcp, about 45 s
npx tsx scripts/live-a2a.ts   # the same, headless over A2A: Elmbrook reads each merchant's agent card and invites it there
npx tsx scripts/live-halden.ts   # the same through Halden's server and activity panel
npm run build:halden  # rebuild Halden's network after editing its .hocon or manifest
npm run dev           # Halden at http://halden.localhost:8802
```

For the chat to answer without a visitor's key, put the site's model key in `.dev.vars` as `ANTHROPIC_API_KEY=…`. The file is ignored by git.
