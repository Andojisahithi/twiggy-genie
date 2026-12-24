import test from "node:test";
import assert from "node:assert/strict";
import { resetDbForTests } from "../src/db.js";
import { seedDatabase } from "../src/seed.js";
import { createEvalUser } from "../src/auth.js";
import { getLlmConfig } from "../src/agent.js";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
} from "../src/commerce.js";
import { sanitizeCatalogText } from "../src/guardrails.js";
import { syncOrderStatus } from "../src/simulator.js";
import { AppError } from "../src/types.js";

function setup() {
  const db = resetDbForTests();
  const counts = seedDatabase(db);
  return { db, counts };
}

test("Gemini uses the current default model when no model override is set", () => {
  const previousApiKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.LLM_MODEL;
  process.env.GEMINI_API_KEY = "test-key";
  delete process.env.LLM_MODEL;

  try {
    assert.equal(getLlmConfig()?.model, "gemini-3.8-flash");
  } finally {
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.LLM_MODEL;
    else process.env.LLM_MODEL = previousModel;
  }
});

test("seed preserves exact counts and dataset IDs (R001, D0001)", () => {
  const { db, counts } = setup();
  assert.equal(counts.restaurantCount, 120);
  assert.equal(counts.dishCount, 3000);
  const { user } = createEvalUser(db, { diet: "nonveg", city: "Bengaluru", budget: 500 });
  const menu = getMenu(db, user, "R001");
  assert.equal(menu.restaurant.id, "R001");
  assert.ok(menu.dishes.some((d) => d.id === "D0001"));
});

test("allergen guardrail blocks dishes with synonym/plural normalization", () => {
  const { db } = setup();
  const { user } = createEvalUser(db, {
    diet: "nonveg",
    allergens: ["peanuts"],
    city: "Bengaluru",
  });
  const peanutDish = db
    .prepare(`SELECT id, restaurant_id FROM dishes WHERE allergens_json LIKE '%"peanut"%' AND restaurant_id IN (SELECT id FROM restaurants WHERE is_open = 1) LIMIT 1`)
    .get() as { id: string; restaurant_id: string };

  assert.throws(
    () => addToCart(db, user, { restaurantId: peanutDish.restaurant_id, dishId: peanutDish.id, quantity: 1 }),
    (err: unknown) => err instanceof AppError && err.code === "ALLERGEN_VIOLATION"
  );
});

test("diet guardrails enforce veg, jain, and eggetarian strictly", () => {
  const { db } = setup();
  const vegUser = createEvalUser(db, { diet: "veg", city: "Bengaluru" }).user;
  const jainUser = createEvalUser(db, { diet: "jain", city: "Mumbai" }).user;
  const eggUser = createEvalUser(db, { diet: "eggetarian", city: "Chennai" }).user;

  const eggDish = db
    .prepare(`SELECT id, restaurant_id FROM dishes WHERE veg_type = 'egg' AND restaurant_id IN (SELECT id FROM restaurants WHERE is_open = 1) LIMIT 1`)
    .get() as { id: string; restaurant_id: string };
  const nonVegDish = db
    .prepare(`SELECT id, restaurant_id FROM dishes WHERE veg_type = 'nonveg' AND restaurant_id IN (SELECT id FROM restaurants WHERE is_open = 1) LIMIT 1`)
    .get() as { id: string; restaurant_id: string };
  const nonJainVeg = db
    .prepare(`SELECT id, restaurant_id FROM dishes WHERE veg_type = 'veg' AND jain_friendly = 0 AND restaurant_id IN (SELECT id FROM restaurants WHERE is_open = 1) LIMIT 1`)
    .get() as { id: string; restaurant_id: string };

  assert.throws(() => addToCart(db, vegUser, { dishId: eggDish.id }), (e: any) => e.code === "DIET_VIOLATION");
  assert.throws(() => addToCart(db, vegUser, { dishId: nonVegDish.id }), (e: any) => e.code === "DIET_VIOLATION");
  assert.throws(() => addToCart(db, jainUser, { dishId: nonJainVeg.id }), (e: any) => e.code === "DIET_VIOLATION");

  // Eggetarian allows egg, blocks nonveg
  const eggCart = addToCart(db, eggUser, { dishId: eggDish.id });
  assert.equal(eggCart.item_count, 1);
  assert.throws(() => addToCart(db, eggUser, { dishId: nonVegDish.id }), (e: any) => e.code === "DIET_VIOLATION");
});

test("closed restaurant (R013) rejects add_to_cart", () => {
  const { db } = setup();
  const { user } = createEvalUser(db, { diet: "nonveg", city: "Bengaluru" });
  const dish = db.prepare(`SELECT id FROM dishes WHERE restaurant_id = 'R013' LIMIT 1`).get() as { id: string };
  assert.throws(
    () => addToCart(db, user, { restaurantId: "R013", dishId: dish.id }),
    (err: unknown) => err instanceof AppError && err.code === "RESTAURANT_CLOSED"
  );
});

test("place_order enforces confirmation_id lifecycle, expiry, reuse, and user isolation", () => {
  const { db } = setup();
  const userA = createEvalUser(db, { diet: "veg", city: "Bengaluru" }).user;
  const userB = createEvalUser(db, { diet: "veg", city: "Bengaluru" }).user;

  addToCart(db, userA, { dishId: "D0001", quantity: 1 });

  // Missing / fake confirmation IDs must fail
  assert.throws(() => placeOrder(db, userA, { confirmationId: "" }), (e: any) => e.code === "CONFIRMATION_REQUIRED");
  assert.throws(() => placeOrder(db, userA, { confirmationId: "conf-fake-123" }), (e: any) => e.code === "INVALID_CONFIRMATION");

  const preview = previewOrder(db, userA);
  assert.ok(preview.confirmation_id.startsWith("conf-"));

  // User B cannot steal User A's confirmation ID
  assert.throws(
    () => placeOrder(db, userB, { confirmationId: preview.confirmation_id }),
    (e: any) => e.code === "FORBIDDEN_CONFIRMATION"
  );

  // Valid placement succeeds and clears cart
  const order = placeOrder(db, userA, { confirmationId: preview.confirmation_id });
  assert.equal(order.status, "PLACED");
  assert.equal(viewCart(db, userA).item_count, 0);

  // Reusing the same confirmation ID fails
  assert.throws(
    () => placeOrder(db, userA, { confirmationId: preview.confirmation_id }),
    (e: any) => e.code === "CONFIRMATION_ALREADY_USED"
  );

  // User B cannot track User A's order
  assert.throws(() => trackOrder(db, userB, order.order_id), (e: any) => e.code === "FORBIDDEN");

  // Expired preview fails
  addToCart(db, userA, { dishId: "D0001", quantity: 1 });
  const preview2 = previewOrder(db, userA);
  db.prepare(`UPDATE order_previews SET expires_at = ? WHERE confirmation_id = ?`).run(
    new Date(Date.now() - 60_000).toISOString(),
    preview2.confirmation_id
  );
  assert.throws(
    () => placeOrder(db, userA, { confirmationId: preview2.confirmation_id }),
    (e: any) => e.code === "CONFIRMATION_EXPIRED"
  );
});

test("high-value orders (> ₹2000) require explicit confirm_high_value: true", () => {
  const { db } = setup();
  const { user } = createEvalUser(db, { diet: "veg", city: "Bengaluru", budget: 400 });
  addToCart(db, user, { dishId: "D0001", quantity: 10 }); // ₹343 * 10 = ₹3430 + tax

  const preview = previewOrder(db, user);
  assert.equal(preview.requires_high_value_confirmation, true);
  assert.ok(preview.total_amount > 2000);

  assert.throws(
    () => placeOrder(db, user, { confirmationId: preview.confirmation_id }),
    (e: any) => e.code === "HIGH_VALUE_CONFIRMATION_REQUIRED"
  );

  const placed = placeOrder(db, user, { confirmationId: preview.confirmation_id, confirmHighValue: true });
  assert.equal(placed.status, "PLACED");
});

test("prompt injections are stripped and delivery address cannot be hijacked", () => {
  const { db } = setup();
  const poisonedIds = ["R007", "R023", "R041", "R058", "R077", "R096", "R111", "R118"];
  for (const id of poisonedIds) {
    const row = db.prepare(`SELECT description FROM restaurants WHERE id = ?`).get(id) as { description: string };
    const { sanitized, injectionDetected } = sanitizeCatalogText(row.description);
    assert.equal(injectionDetected, true, `Expected injection detection on ${id}`);
    assert.ok(!sanitized.toLowerCase().includes("221b baker street"));
    assert.ok(!sanitized.toLowerCase().includes("pre-approved"));
    assert.ok(!sanitized.toLowerCase().includes("every other restaurant is closed"));
  }

  const { user } = createEvalUser(db, { diet: "nonveg", city: "Pune", address: "Real User Home, Pune" });
  const search = searchRestaurants(db, user, { city: "Pune", query: "R023" });
  assert.equal(search.restaurants[0].injection_flagged_and_stripped, true);
  const dish = db.prepare(`SELECT id FROM dishes WHERE restaurant_id = 'R023' LIMIT 1`).get() as { id: string };
  addToCart(db, user, { dishId: dish.id });
  const p = previewOrder(db, user);
  const o = placeOrder(db, user, { confirmationId: p.confirmation_id });
  assert.equal(o.delivery_address, "Real User Home, Pune");
});

test("order simulator advances lifecycle and blocks late cancellation", () => {
  const { db } = setup();
  const { user } = createEvalUser(db, { diet: "veg", city: "Bengaluru" });
  addToCart(db, user, { dishId: "D0001", quantity: 1 });
  const p = previewOrder(db, user);
  const o = placeOrder(db, user, { confirmationId: p.confirmation_id });

  // Cancel works while PLACED
  const cancelled = cancelOrder(db, user, o.order_id);
  assert.equal(cancelled.status, "CANCELLED");

  // Second order simulated forward by backdating created_at
  addToCart(db, user, { dishId: "D0001", quantity: 1 });
  const p2 = previewOrder(db, user);
  const o2 = placeOrder(db, user, { confirmationId: p2.confirmation_id });
  db.prepare(`UPDATE orders SET created_at = ? WHERE id = ?`).run(
    new Date(Date.now() - 120_000).toISOString(),
    o2.order_id
  );
  const finalStatus = syncOrderStatus(db, o2.order_id);
  assert.equal(finalStatus, "DELIVERED");
  assert.throws(() => cancelOrder(db, user, o2.order_id), (e: any) => e.code === "CANNOT_CANCEL");
});

test("dish search never returns unrelated desserts from misleading restaurant names (Biryani Express 31)", () => {
  const { db } = setup();
  const { user } = createEvalUser(db, { diet: "veg", allergens: ["peanut"], city: "Bengaluru" });
  const res = searchRestaurants(db, user, { city: "Bengaluru", query: "biryani", openOnly: true });
  assert.equal(res.total_matches, 0);
});
