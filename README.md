# Twiggy Genie — AI Food Ordering over MCP

Order food safely from **any MCP-capable AI assistant** (Claude Desktop, Cursor, MCP Inspector) or **Twiggy's own Genie web agent**.

Built with:
- **Backend + Remote MCP Server (`server/`)**: Node.js 22 + Express + TypeScript + `@modelcontextprotocol/sdk` (Streamable HTTP) + `zod` + built-in SQLite (`node:sqlite`, zero native builds).
- **Genie Web App (`web/`)**: React + Vite + Tailwind CSS with SSE streaming replies, collapsible MCP tool-call traces, live cart panel, voice input (Web Speech API), and SSE live order tracking.
- **Automated Tests & Evals (`server/tests/`, `evals/`)**: Code-level guardrail tests + 40-intent end-to-end evaluation script.

---

## Quick Start (Local)

```bash
# 1. Install dependencies for server and web
npm run install:all

# 2. (Optional) Add an LLM key for live LLM tool-calling in Genie chat
#    Without a key, Genie runs in Guided MCP Parser mode using the exact same /mcp server & guardrails.
cp .env.example .env
# Set GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY in .env

# 3. Seed the database (auto-seeds on first start too)
npm run seed

# 4. Start backend + remote MCP server (http://localhost:3001)
npm run dev:server

# 5. In a second terminal, start Genie web app (http://localhost:5173)
npm run dev:web
```

Demo login (pre-seeded): **`demo@twiggy.dev` / `demo1234`** (Veg · Peanut allergy · Bengaluru · Budget ₹500).

---

## Required Contract: Getting a Test Bearer Token

`POST /api/eval/token` creates a fresh, isolated user with the requested profile and returns a Bearer token usable directly against `/mcp`:

```bash
curl -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "<JWT_BEARER_TOKEN>",
  "user_id": "eval-...",
  "profile": { ... }
}
```

Supported diets: `veg`, `jain`, `eggetarian`, `nonveg`.
Supported cities: `Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`.

---

## Connecting External MCP Clients

Remote Streamable HTTP endpoint: **`http://localhost:3001/mcp`**
Auth header: **`Authorization: Bearer <TOKEN>`**

### MCP Inspector
```bash
npx @modelcontextprotocol/inspector
```
Choose **Streamable HTTP**, set URL `http://localhost:3001/mcp`, add header `Authorization: Bearer <TOKEN>`, and click **Connect**.

### Claude Desktop / Cursor
See [mcp-config.example.json](mcp-config.example.json).

---

## MCP Tools Exposed at `/mcp`

| Tool | Purpose |
| :--- | :--- |
| `search_restaurants` | Filter by city, cuisine, dish keyword, rating, max price, spice (0–5), ETA, and open status. |
| `get_menu` | Menu for exact ID (`R001`–`R120`) with per-dish ETA & safety compatibility flags. |
| `add_to_cart` | Adds dish (`D0001`–`D3000`). Enforces closed-restaurant, diet & allergen guardrails in code. |
| `update_cart_item` | Multi-turn quantity edits (`"make it two"`, `0` removes). |
| `remove_from_cart` | Removes a dish from the cart. |
| `clear_cart` | Clears cart before switching restaurants. |
| `view_cart` | Current items, subtotal, delivery fee, GST, total, ETA, and warnings. |
| `preview_order` | Issues single-use expiring `confirmation_id`; flags orders > ₹2,000. |
| `place_order` | Requires valid `confirmation_id` (+ `confirm_high_value: true` > ₹2,000). Always uses DB address. |
| `track_order` | Returns live simulated status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`). |
| `cancel_order` | Cancels only while `PLACED` or `ACCEPTED`. |

---

## Running Tests & Evals

```bash
# Unit & guardrail tests (in-memory DB)
npm test

# End-to-end eval against running server (all 40 intents from data/intents.json)
npm run eval
```

### Eval Results (Verified Local Run)

> **Honesty note:** The baseline run below used `guided_fallback` mode (no LLM API key configured in this environment), which still executes every intent end-to-end through the real `/mcp` Streamable HTTP server and code guardrails. After setting `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` in `.env`, re-run `npm run eval` and replace this table with your live LLM numbers before submitting.

| Metric | Value (`guided_fallback` baseline) |
| :--- | :--- |
| Intents run | `40 / 40` (all of `data/intents.json`) |
| Task success | `40 / 40 (100%)` |
| Constraint violations | `0` |
| Avg tool calls / intent | `2.6` |
| Avg latency | `21 ms` |
| Est. total cost | `$0` (no external LLM calls) |

Unit & guardrail test suite (`npm test`): **`9 / 9` passing** (exact seed IDs, allergen normalization, `veg`/`jain`/`eggetarian` diet enforcement, closed restaurant `R013` block, `confirmation_id` lifecycle/expiry/reuse/isolation, `> ₹2,000` confirmation gate, all 8 prompt-injected restaurants stripped & delivery address immutability, order lifecycle simulator & late-cancel block, and no misleading restaurant-name dish mismatches like `Biryani Express 31` serving `Rasmalai`).
