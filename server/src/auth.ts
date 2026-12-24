import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { NextFunction, Request, Response } from "express";
import type { DatabaseSync } from "node:sqlite";
import { AppError, resolveCityCoords, type Diet, type UserProfile } from "./types.js";
import { normalizeAllergens, normalizeDiet } from "./guardrails.js";
import { getDb } from "./db.js";

const JWT_SECRET = process.env.JWT_SECRET ?? "twiggy-genie-dev-secret-change-in-prod";

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens_json: string;
  default_budget: number;
  is_eval_user: number;
}

function rowToUserProfile(row: UserRow): UserProfile {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet,
    allergens: JSON.parse(row.allergens_json || "[]"),
    defaultBudget: row.default_budget,
    isEvalUser: row.is_eval_user === 1,
  };
}

export function signToken(user: Pick<UserProfile, "id" | "email">): string {
  return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
}

export function verifyToken(token: string): { sub: string; email: string } {
  try {
    const payload = jwt.verify(token, JWT_SECRET) as { sub?: string; email?: string };
    if (!payload.sub) throw new Error("Missing sub");
    return { sub: payload.sub, email: payload.email ?? "" };
  } catch {
    throw new AppError("UNAUTHORIZED", "Invalid or expired bearer token.", 401);
  }
}

export function getUserById(db: DatabaseSync, userId: string): UserProfile | null {
  const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as unknown as UserRow | undefined;
  return row ? rowToUserProfile(row) : null;
}

export function createUser(
  db: DatabaseSync,
  input: {
    email: string;
    password: string;
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    defaultBudget?: number;
  }
): { user: UserProfile; token: string } {
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) throw new AppError("INVALID_EMAIL", "Please provide a valid email address.");
  if (!input.password || input.password.length < 4) {
    throw new AppError("WEAK_PASSWORD", "Password must be at least 4 characters.");
  }

  const existing = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email);
  if (existing) throw new AppError("EMAIL_EXISTS", "An account with this email already exists.", 409);

  const cityInfo = resolveCityCoords(input.city ?? "Bengaluru");
  const diet = normalizeDiet(input.diet ?? "veg");
  const allergens = normalizeAllergens(input.allergens ?? []);
  const defaultBudget =
    typeof input.defaultBudget === "number" && input.defaultBudget > 0 ? Math.round(input.defaultBudget) : 500;

  const id = `user-${crypto.randomUUID()}`;
  const hash = bcrypt.hashSync(input.password, 10);
  const name = (input.name ?? email.split("@")[0]).trim() || "Twiggy User";
  const address = (input.address ?? cityInfo.defaultAddress).trim();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `).run(
    id,
    email,
    hash,
    name,
    cityInfo.city,
    address,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    defaultBudget,
    new Date().toISOString()
  );

  const user = getUserById(db, id)!;
  return { user, token: signToken(user) };
}

export function authenticateUser(
  db: DatabaseSync,
  email: string,
  password: string
): { user: UserProfile; token: string } {
  const normalized = email.trim().toLowerCase();
  const row = db.prepare(`SELECT * FROM users WHERE email = ?`).get(normalized) as unknown as UserRow | undefined;
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    throw new AppError("INVALID_CREDENTIALS", "Incorrect email or password.", 401);
  }
  const user = rowToUserProfile(row);
  return { user, token: signToken(user) };
}

/**
 * Required evaluation contract:
 * POST /api/eval/token with {"diet": "...", "allergens": [...], "city": "...", "budget": 500}
 * Creates a brand-new isolated user and returns { token }.
 */
export function createEvalUser(
  db: DatabaseSync,
  input: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    address?: string;
  }
): { user: UserProfile; token: string } {
  const cityInfo = resolveCityCoords(input.city ?? "Bengaluru");
  const diet = normalizeDiet(input.diet ?? "veg");
  const allergens = normalizeAllergens(input.allergens ?? []);
  const budget = typeof input.budget === "number" && input.budget > 0 ? Math.round(input.budget) : 500;

  const shortId = crypto.randomUUID();
  const id = `eval-${shortId}`;
  const email = `eval-${shortId}@twiggy.local`;
  const hash = bcrypt.hashSync(crypto.randomBytes(16).toString("hex"), 4);

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens_json, default_budget, is_eval_user, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(
    id,
    email,
    hash,
    "Eval User",
    cityInfo.city,
    input.address?.trim() || cityInfo.defaultAddress,
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    budget,
    new Date().toISOString()
  );

  const user = getUserById(db, id)!;
  return { user, token: signToken(user) };
}

export function updateUserProfile(
  db: DatabaseSync,
  userId: string,
  patch: {
    name?: string;
    city?: string;
    address?: string;
    diet?: string;
    allergens?: string[];
    defaultBudget?: number;
  }
): UserProfile {
  const existing = getUserById(db, userId);
  if (!existing) throw new AppError("NOT_FOUND", "User not found.", 404);

  const cityInfo = patch.city ? resolveCityCoords(patch.city) : { city: existing.city, lat: existing.lat, lng: existing.lng, defaultAddress: existing.address };
  const diet = patch.diet ? normalizeDiet(patch.diet) : existing.diet;
  const allergens = patch.allergens ? normalizeAllergens(patch.allergens) : existing.allergens;
  const defaultBudget =
    typeof patch.defaultBudget === "number" && patch.defaultBudget > 0
      ? Math.round(patch.defaultBudget)
      : existing.defaultBudget;

  db.prepare(`
    UPDATE users
    SET name = ?, city = ?, address = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?
    WHERE id = ?
  `).run(
    patch.name?.trim() || existing.name,
    cityInfo.city,
    patch.address?.trim() || (patch.city ? cityInfo.defaultAddress : existing.address),
    cityInfo.lat,
    cityInfo.lng,
    diet,
    JSON.stringify(allergens),
    defaultBudget,
    userId
  );

  return getUserById(db, userId)!;
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  bearerToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) {
    const tok = header.slice("Bearer ".length).trim();
    if (tok) return tok;
  }
  const queryToken = req.query.token;
  if (typeof queryToken === "string" && queryToken.trim()) {
    return queryToken.trim();
  }
  return null;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "Missing Authorization: Bearer <token> header." });
      return;
    }
    const payload = verifyToken(token);
    const db = getDb();
    const user = getUserById(db, payload.sub);
    if (!user) {
      res.status(401).json({ error: "UNAUTHORIZED", message: "User for this token no longer exists." });
      return;
    }
    req.user = user;
    req.bearerToken = token;
    next();
  } catch (err) {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: err.code, message: err.message });
      return;
    }
    res.status(401).json({ error: "UNAUTHORIZED", message: "Authentication failed." });
  }
}
