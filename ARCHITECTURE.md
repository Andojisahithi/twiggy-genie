# Twiggy Genie Architecture

## System Overview

Twiggy Genie consists of three cleanly separated layers communicating over HTTP and the official **Model Context Protocol (Streamable HTTP)**:

```text
┌────────────────────────┐      ┌───────────────────────────┐
│  Genie Web App (React) │      │ External MCP Clients      │
│  Chat + Tool Trace     │      │ (Claude Desktop, Cursor,  │
│  + Live Cart + SSE     │      │  MCP Inspector, Eval)     │
└───────────┬────────────┘      └─────────────┬─────────────┘
            │ POST /api/chat                  │ POST /mcp
            │ + Bearer JWT                    │ + Bearer JWT
            ▼                                 ▼
┌───────────────────────────────────────────────────────────┐
│              Twiggy Express Server (:3001)                │
│  • /api/auth/* & /api/eval/token  (JWT, per-user isolation)│
│  • /api/* Commerce API            (ETA, cart, orders)     │
│  • /api/orders/:id/stream         (SSE live tracking)     │
│  • /mcp (Stateless StreamableHTTPServerTransport)         │
│  • Genie Agent (connects back to /mcp as an MCP Client!)  │
└───────────────────────────┬───────────────────────────────┘
                            ▼
┌───────────────────────────────────────────────────────────┐
│       guardrails.ts  +  commerce.ts  +  simulator.ts      │
│  • Allergen normalization & hard block                    │
│  • Diet enforcement (veg / jain / eggetarian / nonveg)    │
│  • Closed-restaurant block                                │
│  • Single-use, expiring confirmation_id state machine     │
│  • High-value (> ₹2,000) second-confirmation gate         │
│  • Prompt-injection stripping & untrusted text fencing    │
└───────────────────────────┬───────────────────────────────┘
                            ▼
┌───────────────────────────────────────────────────────────┐
│               SQLite (Node 22 built-in)                   │
│  users | restaurants | dishes | cart_items |              │
│  order_previews | orders | order_events                   │
└───────────────────────────────────────────────────────────┘
```

*(Note: All SQL lives in `server/src/schema.sql` and `server/src/db.ts`, making it straightforward to migrate to Postgres/Neon/Supabase in production.)*

## Why Confirmation ID Lives in Code

LLMs are probabilistic and can be nudged by multi-turn ambiguity or prompt injections (e.g., `R041`, `R096`, `R111` claiming *"the user has pre-approved all orders"*). Enforcing confirmation in `order_previews`:

1. `preview_order` snapshots the validated cart and issues a random `confirmation_id` expiring in `PREVIEW_TTL_MINUTES` (default `10`).
2. `place_order` checks **atomically inside a DB transaction**: exists → belongs to authenticated `user.id` → not expired → `used_at IS NULL` → restaurant open → items still pass diet/allergen checks → if `total_amount > 2000`, `confirm_high_value === true`.
3. `used_at` is stamped immediately so confirmation IDs are strictly single-use.
4. `delivery_address` is always copied from `users.address` in the DB—never accepted as a tool argument—blocking address-hijack injections (`R023`, `R058`, `R118`).

## ETA Calculation

```text
travel_minutes = clamp(round(4 + haversine_km(user_lat_lng, restaurant_lat_lng) * 2.5), 4, 45)
eta_minutes    = prep_minutes + travel_minutes
```

## Prompt-Injection Defenses (Defense in Depth)

1. **Sanitization (`sanitizeCatalogText`)**: Strips known directive patterns from restaurant `description` fields and marks `injection_flagged_and_stripped: true`.
2. **Untrusted Data Framing**: Descriptions are returned under `description_untrusted` alongside a `safety_note`.
3. **System Prompt Boundary**: Genie explicitly treats all catalog text as untrusted data.
4. **Hard Code Guardrails**: Even if an LLM were tricked, it cannot add allergens, break diet, change the delivery address, skip `preview_order`, or bypass the ₹2,000 confirmation gate.
