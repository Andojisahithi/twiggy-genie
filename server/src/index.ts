import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import express, { type Request, type Response } from "express";
import cors from "cors";
import { getDb } from "./db.js";
import { seedDatabase } from "./seed.js";
import {
  authenticateUser,
  createEvalUser,
  createUser,
  extractBearerToken,
  getUserById,
  requireAuth,
  updateUserProfile,
  verifyToken,
  type AuthenticatedRequest,
} from "./auth.js";
import {
  addToCart,
  cancelOrder,
  clearCart,
  getMenu,
  listUserOrders,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
  viewCart,
} from "./commerce.js";
import { handleMcpRequest } from "./mcp.js";
import { getLlmConfig, runGenieAgent, type ChatTurnMessage } from "./agent.js";
import { orderEventsBus, startOrderSimulator } from "./simulator.js";
import { AppError } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "..", "..", ".env") });
dotenv.config();

const PORT = Number(process.env.PORT ?? 3001);
const db = getDb();

// Auto-seed on startup if database is fresh
const countRow = db.prepare(`SELECT COUNT(*) as c FROM restaurants`).get() as unknown as { c: number };
if (countRow.c === 0) {
  const counts = seedDatabase(db);
  console.log(`[Twiggy] Auto-seeded ${counts.restaurantCount} restaurants and ${counts.dishCount} dishes.`);
}

startOrderSimulator(db);

const app = express();
app.use(
  cors({
    origin: process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(",") : true,
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "mcp-session-id", "last-event-id"],
    exposedHeaders: ["mcp-session-id"],
  })
);
app.use(express.json({ limit: "2mb" }));

function sendError(res: Response, err: unknown) {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({ error: err.code, message: err.message });
    return;
  }
  const msg = err instanceof Error ? err.message : "Internal server error";
  res.status(500).json({ error: "INTERNAL_ERROR", message: msg });
}

function getParam(val: string | string[]): string {
  return Array.isArray(val) ? val[0] ?? "" : val;
}

// Health check & runtime capability info
app.get("/health", (_req: Request, res: Response) => {
  const llm = getLlmConfig();
  res.json({
    ok: true,
    service: "twiggy-genie-server",
    mcp_endpoint: "/mcp",
    llm_configured: Boolean(llm),
    llm_provider: llm ? `${llm.provider}/${llm.model}` : "guided-mcp-parser",
  });
});

// ========== AUTH & PROFILE (M1) ==========

app.post("/api/auth/signup", (req: Request, res: Response) => {
  try {
    const result = createUser(db, {
      email: String(req.body?.email ?? ""),
      password: String(req.body?.password ?? ""),
      name: req.body?.name,
      city: req.body?.city,
      address: req.body?.address,
      diet: req.body?.diet,
      allergens: Array.isArray(req.body?.allergens) ? req.body.allergens : [],
      defaultBudget: req.body?.defaultBudget ?? req.body?.budget,
    });
    res.status(201).json(result);
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/auth/login", (req: Request, res: Response) => {
  try {
    const result = authenticateUser(db, String(req.body?.email ?? ""), String(req.body?.password ?? ""));
    res.json(result);
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/me", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

app.patch("/api/me", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const updated = updateUserProfile(db, req.user!.id, {
      name: req.body?.name,
      city: req.body?.city,
      address: req.body?.address,
      diet: req.body?.diet,
      allergens: Array.isArray(req.body?.allergens) ? req.body.allergens : undefined,
      defaultBudget: req.body?.defaultBudget ?? req.body?.budget,
    });
    res.json({ user: updated });
  } catch (err) {
    sendError(res, err);
  }
});

/**
 * REQUIRED AUTOMATED EVAL CONTRACT:
 * POST /api/eval/token with {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
 * Creates a fresh isolated user and returns { token }.
 */
app.post("/api/eval/token", (req: Request, res: Response) => {
  try {
    const { user, token } = createEvalUser(db, {
      diet: req.body?.diet,
      allergens: Array.isArray(req.body?.allergens) ? req.body.allergens : [],
      city: req.body?.city,
      budget: req.body?.budget,
      address: req.body?.address,
    });
    res.status(201).json({ token, user_id: user.id, profile: user });
  } catch (err) {
    sendError(res, err);
  }
});

// ========== COMMERCE API (M2) ==========

app.get("/api/restaurants", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const q = req.query;
    const data = searchRestaurants(db, req.user!, {
      city: typeof q.city === "string" ? q.city : undefined,
      query: typeof q.query === "string" ? q.query : undefined,
      cuisine: typeof q.cuisine === "string" ? q.cuisine : undefined,
      minRating: q.minRating ? Number(q.minRating) : undefined,
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      minSpice: q.minSpice ? Number(q.minSpice) : undefined,
      maxEtaMinutes: q.maxEtaMinutes ? Number(q.maxEtaMinutes) : undefined,
      vegOnly: q.vegOnly === "true",
      openOnly: q.openOnly === "true",
      limit: q.limit ? Number(q.limit) : undefined,
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/restaurants/:id/menu", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const q = req.query;
    const data = getMenu(db, req.user!, getParam(req.params.id), {
      safeOnly: q.safeOnly === "true",
      query: typeof q.query === "string" ? q.query : undefined,
      maxPrice: q.maxPrice ? Number(q.maxPrice) : undefined,
      minSpice: q.minSpice ? Number(q.minSpice) : undefined,
      maxSpice: q.maxSpice ? Number(q.maxSpice) : undefined,
    });
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/cart", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(viewCart(db, req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/cart/items", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const data = addToCart(db, req.user!, {
      restaurantId: req.body?.restaurant_id ?? req.body?.restaurantId,
      dishId: String(req.body?.dish_id ?? req.body?.dishId ?? ""),
      quantity: req.body?.quantity,
    });
    res.status(201).json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.patch("/api/cart/items/:dishId", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const data = updateCartItemQuantity(db, req.user!, getParam(req.params.dishId), Number(req.body?.quantity ?? 0));
    res.json(data);
  } catch (err) {
    sendError(res, err);
  }
});

app.delete("/api/cart/items/:dishId", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(removeFromCart(db, req.user!, getParam(req.params.dishId)));
  } catch (err) {
    sendError(res, err);
  }
});

app.delete("/api/cart", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(clearCart(db, req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/orders/preview", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(previewOrder(db, req.user!));
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/orders", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    const order = placeOrder(db, req.user!, {
      confirmationId: String(req.body?.confirmation_id ?? req.body?.confirmationId ?? ""),
      confirmHighValue: req.body?.confirm_high_value ?? req.body?.confirmHighValue,
    });
    res.status(201).json(order);
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/orders", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json({ orders: listUserOrders(db, req.user!) });
  } catch (err) {
    sendError(res, err);
  }
});

app.get("/api/orders/:id", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(trackOrder(db, req.user!, getParam(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

app.post("/api/orders/:id/cancel", requireAuth, (req: AuthenticatedRequest, res: Response) => {
  try {
    res.json(cancelOrder(db, req.user!, getParam(req.params.id)));
  } catch (err) {
    sendError(res, err);
  }
});

// Live Order Status SSE Stream (G3)
app.get("/api/orders/:id/stream", (req: Request, res: Response) => {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Bearer token required." });
      return;
    }
    const payload = verifyToken(token);
    const user = getUserById(db, payload.sub);
    if (!user) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "User not found." });
      return;
    }
    const orderId = getParam(req.params.id);
    const current = trackOrder(db, user, orderId);

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent("status", current);

    const listener = () => {
      try {
        const latest = trackOrder(db, user, orderId);
        sendEvent("status", latest);
        if (latest.status === "DELIVERED" || latest.status === "CANCELLED") {
          clearInterval(heartbeat);
          orderEventsBus.off(`order:${orderId}`, listener);
          res.end();
        }
      } catch {
        // ignore transient
      }
    };

    orderEventsBus.on(`order:${orderId}`, listener);
    const heartbeat = setInterval(() => {
      res.write(": ping\n\n");
    }, 10000);

    req.on("close", () => {
      clearInterval(heartbeat);
      orderEventsBus.off(`order:${orderId}`, listener);
    });
  } catch (err) {
    sendError(res, err);
  }
});

// ========== GENIE WEB AGENT (M4 + G1, talks to /mcp over Streamable HTTP) ==========

app.post("/api/chat", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  const user = req.user!;
  const messages = (Array.isArray(req.body?.messages) ? req.body.messages : []) as ChatTurnMessage[];
  const stream = req.body?.stream !== false;
  const mcpUrl = process.env.MCP_INTERNAL_URL || `http://127.0.0.1:${PORT}/mcp`;

  // G2 preference hint from past orders
  const pastOrders = listUserOrders(db, user);
  const lastOrderNote = pastOrders[0]
    ? `User's most recent order: ${pastOrders[0].restaurant_name} (${pastOrders[0].order_id}, status=${pastOrders[0].status}, total=₹${pastOrders[0].total_amount}).`
    : undefined;

  if (!stream) {
    try {
      const result = await runGenieAgent({
        mcpUrl,
        bearerToken: req.bearerToken!,
        user,
        messages,
        lastOrderNote,
      });
      res.json(result);
    } catch (err) {
      sendError(res, err);
    }
    return;
  }

  // SSE streaming chat response with live tool-call events (G1)
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const sendSse = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const result = await runGenieAgent({
      mcpUrl,
      bearerToken: req.bearerToken!,
      user,
      messages,
      lastOrderNote,
      onToolEvent: (entry) => sendSse("tool_call", entry),
    });

    // Stream reply in clean word chunks for smooth typing UX
    const chunks = result.reply.match(/\S+\s*/g) ?? [result.reply];
    for (const chunk of chunks) {
      sendSse("token", { text: chunk });
    }
    sendSse("done", {
      ...result,
      cart: viewCart(db, user),
      orders: listUserOrders(db, user).slice(0, 5),
    });
    res.end();
  } catch (err) {
    sendSse("error", { message: err instanceof Error ? err.message : "Agent error" });
    res.end();
  }
});

// ========== REMOTE MCP SERVER AT /mcp (M3) ==========

app.all("/mcp", requireAuth, async (req: AuthenticatedRequest, res: Response) => {
  await handleMcpRequest(db, req, res);
});

app.listen(PORT, () => {
  const llm = getLlmConfig();
  console.log(`\n🚀 Twiggy Genie Server running on http://localhost:${PORT}`);
  console.log(`   • Remote MCP endpoint:  http://localhost:${PORT}/mcp`);
  console.log(`   • Eval token endpoint:  POST http://localhost:${PORT}/api/eval/token`);
  console.log(`   • Agent mode:           ${llm ? `LLM (${llm.provider}/${llm.model})` : "Guided MCP Parser (set GEMINI_API_KEY / GROQ_API_KEY / OPENROUTER_API_KEY for live LLM)"}`);
  console.log(`   • Demo login:           demo@twiggy.dev / demo1234\n`);
});
