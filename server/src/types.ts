export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export type VegType = "veg" | "egg" | "nonveg";

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
  isEvalUser: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface Dish {
  id: string;
  restaurantId: string;
  name: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  price: number;
  prepMinutes: number;
  rating: number;
}

export interface CartLine {
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  vegType: VegType;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  prepMinutes: number;
}

export const CITY_COORDS: Record<string, { lat: number; lng: number; defaultAddress: string }> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871, defaultAddress: "MG Road, Bengaluru" },
  Mumbai: { lat: 19.05897, lng: 72.87822, defaultAddress: "Bandra West, Mumbai" },
  Delhi: { lat: 28.62248, lng: 77.21457, defaultAddress: "Connaught Place, New Delhi" },
  Hyderabad: { lat: 17.38923, lng: 78.48036, defaultAddress: "Banjara Hills, Hyderabad" },
  Pune: { lat: 18.51159, lng: 73.87447, defaultAddress: "Koregaon Park, Pune" },
  Chennai: { lat: 13.06893, lng: 80.27467, defaultAddress: "T. Nagar, Chennai" },
};

export function resolveCityCoords(city: string) {
  const normalized = city.trim().toLowerCase();
  const match = Object.entries(CITY_COORDS).find(([name]) => name.toLowerCase() === normalized);
  if (match) return { city: match[0], ...match[1] };
  return { city: "Bengaluru", ...CITY_COORDS.Bengaluru };
}

export class AppError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}
