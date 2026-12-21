# Agentic tender

A sealed tender for a housebuilder's materials package, run between builders' merchants' agents and settled in [Mattering](https://mattering.ai). It is an entry to the Open Agentic Web Challenge. Every firm, person and place is fictional.

## The idea

Companies' agents are public and findable. The deal happens between them, headless. People see it, and stay in control, inside their own company's systems.

- **Public:** each merchant's agent, found by its [A2A](https://a2a-protocol.org) agent card at `/.well-known/agent-card.json`, reachable over A2A and MCP. No public website takes part in the deal.
- **Headless:** Elmbrook Homes' procurement system reads each approved merchant's agent card, asks capacity, starts a sealed tender in Mattering and invites the merchants over A2A, with a key each merchant issued to Elmbrook. Each merchant's engine prices on its own rules, joins with a floor its people set, and seals one bid. Mattering refuses any bid below a merchant's floor, and the bids open together at a public clock.
- **Internal:** what people see is each company's own system. Halden's order desk is here; Elmbrook procurement, the buyer's, is next. Each is shown openly as a demonstration; real ones sit behind sign-in.

## What is here so far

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
| `llm-proxy.ts` | The model proxy a site pays for, so visitors can use its assistant without a key (for Elmbrook procurement). |

The merchants, in `sites/`:

| Merchant | What it shows |
| --- | --- |
| `halden` | **Halden order desk**, its pricing and order team's screen: each invitation as it arrives, the engine's price and floor, the try below the floor that Mattering refuses, the result, the call-off schedule once won, and the agent traffic. Its "price the next tender yourself" switch lets a judge set Halden's floor and approve its bid, as its pricing manager. |
| `brannock` | Brannock & Vale: its agent only. The address answers with a pointer to its agent card. A merchant that connected its existing systems to an agent and changed nothing else. |
| `sorrel` | Sorrel Timber Distribution: its agent only. It supplies timber and sheet, not the whole package, and says so when asked. |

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
npm run dev                    # Halden's order desk at http://halden.localhost:8802; Brannock & Vale :8803 and Sorrel :8804, agents only
npx tsx scripts/dev-tender.ts  # Elmbrook's side against them, over A2A, with a real tender in hosted Mattering (about 45 s)
npm run tender:a2a             # the same, all in one process
npm run tender:live            # the engines alone against hosted mattering.ai/mcp
```

`npm run dev` makes up the keys each merchant issues to Elmbrook at every start and writes them to `.dev-keys.json`, which git ignores; `dev-tender.ts` reads them. Turn on "Price the next tender yourself" in Halden's order desk before running it to price Halden's bid by hand.
