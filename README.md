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

## Run

```bash
npm install
npm test
npm run tender:live   # the whole tender against hosted mattering.ai/mcp, about 45 s
```
