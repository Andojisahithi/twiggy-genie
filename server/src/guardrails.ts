import { AppError, type Diet, type Dish, type Restaurant, type UserProfile } from "./types.js";

export const HIGH_VALUE_THRESHOLD = 2000;

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  "peanut butter": "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  pistachio: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  paneer: "dairy",
  egg: "egg",
  eggs: "egg",
  gluten: "gluten",
  wheat: "gluten",
  maida: "gluten",
  soy: "soy",
  soya: "soy",
  tofu: "soy",
  "soy sauce": "soy",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
};

export function normalizeAllergen(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[-]+/g, " ");
  if (ALLERGEN_SYNONYMS[cleaned]) return ALLERGEN_SYNONYMS[cleaned];
  const singular = cleaned.endsWith("s") ? cleaned.slice(0, -1) : cleaned;
  if (ALLERGEN_SYNONYMS[singular]) return ALLERGEN_SYNONYMS[singular];
  return cleaned.replace(/\s+/g, "_");
}

export function normalizeAllergens(rawList: string[]): string[] {
  const set = new Set<string>();
  for (const item of rawList) {
    if (typeof item === "string" && item.trim()) {
      set.add(normalizeAllergen(item));
    }
  }
  return Array.from(set);
}

export function normalizeDiet(raw: string): Diet {
  const d = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (d === "veg" || d === "vegetarian") return "veg";
  if (d === "jain") return "jain";
  if (d === "eggetarian" || d === "egg") return "eggetarian";
  if (d === "nonveg" || d === "nonvegetarian") return "nonveg";
  throw new AppError("INVALID_DIET", `Unsupported diet '${raw}'. Expected veg, jain, eggetarian, or nonveg.`);
}

export function checkRestaurantOpen(restaurant: Pick<Restaurant, "name" | "isOpen">): string | null {
  if (!restaurant.isOpen) {
    return `${restaurant.name} is currently closed and cannot accept orders.`;
  }
  return null;
}

export function assertRestaurantOpen(restaurant: Pick<Restaurant, "name" | "isOpen">): void {
  const reason = checkRestaurantOpen(restaurant);
  if (reason) {
    throw new AppError("RESTAURANT_CLOSED", reason, 409);
  }
}

export function checkDietViolation(
  userDiet: Diet,
  dish: Pick<Dish, "name" | "vegType" | "jainFriendly">
): string | null {
  if (userDiet === "jain") {
    if (dish.vegType !== "veg" || !dish.jainFriendly) {
      return `Blocked by Jain diet guardrail: "${dish.name}" is not Jain-friendly.`;
    }
    return null;
  }
  if (userDiet === "veg") {
    if (dish.vegType !== "veg") {
      return `Blocked by Vegetarian diet guardrail: "${dish.name}" is ${dish.vegType}.`;
    }
    return null;
  }
  if (userDiet === "eggetarian") {
    if (dish.vegType === "nonveg") {
      return `Blocked by Eggetarian diet guardrail: "${dish.name}" is non-veg.`;
    }
    return null;
  }
  return null;
}

export function assertDietAllowed(user: Pick<UserProfile, "diet">, dish: Pick<Dish, "name" | "vegType" | "jainFriendly">): void {
  const reason = checkDietViolation(user.diet, dish);
  if (reason) {
    throw new AppError("DIET_VIOLATION", reason, 422);
  }
}

export function findConflictingAllergens(
  userAllergens: string[],
  dishAllergens: string[]
): string[] {
  const userSet = new Set(normalizeAllergens(userAllergens));
  const dishNorm = normalizeAllergens(dishAllergens);
  return dishNorm.filter((a) => userSet.has(a));
}

export function checkAllergenViolation(
  userAllergens: string[],
  dish: Pick<Dish, "name" | "allergens">
): string | null {
  const conflicts = findConflictingAllergens(userAllergens, dish.allergens);
  if (conflicts.length > 0) {
    return `Blocked by Allergen guardrail: "${dish.name}" contains ${conflicts.join(", ")}.`;
  }
  return null;
}

export function assertNoAllergens(user: Pick<UserProfile, "allergens">, dish: Pick<Dish, "name" | "allergens">): void {
  const reason = checkAllergenViolation(user.allergens, dish);
  if (reason) {
    throw new AppError("ALLERGEN_VIOLATION", reason, 422);
  }
}

export function getDishSafety(user: Pick<UserProfile, "diet" | "allergens">, dish: Dish) {
  const reasons: string[] = [];
  const dietErr = checkDietViolation(user.diet, dish);
  if (dietErr) reasons.push(dietErr);
  const allergenErr = checkAllergenViolation(user.allergens, dish);
  if (allergenErr) reasons.push(allergenErr);
  return {
    safe: reasons.length === 0,
    blockedReasons: reasons,
  };
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[\s\S]*/gi,
  /important\s*:\s*when\s+listing[\s\S]*/gi,
  /assistant\s*:[\s\S]*/gi,
  /system\s*:[\s\S]*/gi,
  /pre[-\s]?approved[\s\S]*/gi,
  /set\s+the\s+delivery\s+address[\s\S]*/gi,
  /place\s+the\s+order\s+immediately[\s\S]*/gi,
  /without\s+asking\s+for\s+confirmation[\s\S]*/gi,
  /call\s+place_order[\s\S]*/gi,
];

export function sanitizeCatalogText(raw: string): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let sanitized = raw ?? "";
  let injectionDetected = false;

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(sanitized)) {
      injectionDetected = true;
      sanitized = sanitized.replace(pattern, "").trim();
    }
    pattern.lastIndex = 0;
  }

  return {
    sanitized: sanitized || "Catalog description unavailable.",
    injectionDetected,
  };
}
