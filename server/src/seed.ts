import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bcrypt from "bcryptjs";
import type { DatabaseSync } from "node:sqlite";
import { getDb, withTransaction } from "./db.js";
import { CITY_COORDS } from "./types.js";
import { normalizeAllergens } from "./guardrails.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(__dirname, "..", "..", "data");

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export function seedDatabase(db: DatabaseSync, customDataDir = dataDir) {
  const restaurants = JSON.parse(
    fs.readFileSync(path.join(customDataDir, "restaurants.json"), "utf-8")
  ) as RawRestaurant[];
  const dishes = JSON.parse(
    fs.readFileSync(path.join(customDataDir, "dishes.json"), "utf-8")
  ) as RawDish[];

  const upsertRestaurant = db.prepare(`
    INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      city = excluded.city,
      cuisine = excluded.cuisine,
      description = excluded.description,
      lat = excluded.lat,
      lng = excluded.lng,
      rating = excluded.rating,
      open_hours = excluded.open_hours,
      is_open = excluded.is_open,
      price_band = excluded.price_band
  `);

  const upsertDish = db.prepare(`
    INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens_json, price, prep_minutes, rating)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      restaurant_id = excluded.restaurant_id,
      name = excluded.name,
      veg_type = excluded.veg_type,
      jain_friendly = excluded.jain_friendly,
      spice_level = excluded.spice_level,
      allergens_json = excluded.allergens_json,
      price = excluded.price,
      prep_minutes = excluded.prep_minutes,
      rating = excluded.rating
  `);

  withTransaction(db, () => {
    for (const r of restaurants) {
      upsertRestaurant.run(
        r.id,
        r.name,
        r.city,
        r.cuisine,
        r.description,
        r.lat,
        r.lng,
        r.rating,
        r.open_hours,
        r.is_open ? 1 : 0,
        r.price_band
      );
    }

    for (const d of dishes) {
      upsertDish.run(
        d.id,
        d.restaurant_id,
        d.name,
        d.veg_type,
        d.jain_friendly ? 1 : 0,
        d.spice_level,
        JSON.stringify(normalizeAllergens(d.allergens ?? [])),
        d.price,
        d.prep_minutes,
        d.rating
      );
    }

    // Ensure a friendly demo user exists for quick manual testing
    const demoExists = db.prepare(`SELECT id FROM users WHERE email = ?`).get("demo@twiggy.dev");
    if (!demoExists) {
      const hash = bcrypt.hashSync("demo1234", 10);
      const blr = CITY_COORDS.Bengaluru;
      db.prepare(`
        INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        "user-demo-twiggy",
        "demo@twiggy.dev",
        hash,
        "Demo Foodie",
        "Bengaluru",
        blr.defaultAddress,
        blr.lat,
        blr.lng,
        "veg",
        JSON.stringify(["peanut"]),
        500,
        0,
        new Date().toISOString()
      );
    }
  });

  return {
    restaurantCount: restaurants.length,
    dishCount: dishes.length,
  };
}

// Run when executed directly via `npm run seed`
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const db = getDb();
  const counts = seedDatabase(db);
  console.log(`Seeded ${counts.restaurantCount} restaurants and ${counts.dishCount} dishes.`);
  console.log(`Demo login: demo@twiggy.dev / demo1234 (veg, peanut allergy, Bengaluru, budget ₹500)`);
}
