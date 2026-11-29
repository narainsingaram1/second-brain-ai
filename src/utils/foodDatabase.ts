import CORE_RAW from "../data/foods.json";
import type { CustomFood, FoodItem, FoodPortion, NutrientMap } from "../types";
import { cleanNutrientMap, customFoodToFoodItem, ensureStandardPortions } from "./nutrition";

interface CompactFood {
  id: string;
  n: string;
  c: string;
  nut: NutrientMap;
  p?: Array<{ l: string; g: number }>;
}

function hydrate(row: CompactFood): FoodItem {
  const portions: FoodPortion[] = (row.p || []).map((x) => ({ label: x.l, grams: x.g }));
  return {
    id: row.id,
    name: row.n,
    category: row.c,
    source: "usda",
    nutrientsPer100g: cleanNutrientMap(row.nut),
    portions: ensureStandardPortions(portions),
  };
}

export const CORE_FOODS: FoodItem[] = (CORE_RAW as CompactFood[]).map(hydrate);
const CORE_BY_ID = new Map(CORE_FOODS.map((f) => [f.id, f]));

let fullUsdaFoods: FoodItem[] | null = null;
let fullUsdaPromise: Promise<FoodItem[]> | null = null;

/** Lazily loads all ~7,500 USDA Foundation & SR Legacy foods in browser environments. */
export async function loadFullUsdaDatabase(): Promise<FoodItem[]> {
  if (fullUsdaFoods) return fullUsdaFoods;
  if (typeof window === "undefined" || typeof fetch !== "function") return CORE_FOODS;
  if (!fullUsdaPromise) {
    fullUsdaPromise = fetch("/usda-foods.json")
      .then(async (res) => {
        if (!res.ok) return CORE_FOODS;
        const rows = (await res.json()) as CompactFood[];
        const hydrated = rows.map(hydrate);
        fullUsdaFoods = hydrated;
        return hydrated;
      })
      .catch(() => CORE_FOODS);
  }
  return fullUsdaPromise;
}

const FOOD_ALIASES: Record<string, string> = {
  pb: "peanut butter",
  evap: "evaporated milk",
  chobani: "greek yogurt",
  oikos: "greek yogurt",
  whey: "whey protein",
  oatmeal: "oats raw",
  avo: "avocado",
  egg: "egg whole",
  eggs: "egg whole",
  steak: "beef top sirloin steak",
  chicken: "chicken breast",
  rice: "rice white cooked",
  pasta: "spaghetti cooked",
  fries: "potatoes french fried",
};

function tokenize(q: string): string[] {
  const lowered = q.trim().toLowerCase();
  const expanded = FOOD_ALIASES[lowered] || lowered;
  return expanded
    .split(/[^a-z0-9.%]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1);
}

function scoreFood(food: FoodItem, tokens: string[], rawQuery: string): number {
  const name = food.name.toLowerCase();
  const brand = (food.brand || "").toLowerCase();
  const cat = (food.category || "").toLowerCase();
  const haystack = `${name} ${brand} ${cat}`;
  if (!tokens.length) return food.source === "custom" ? 10 : 1;

  for (const t of tokens) {
    if (!haystack.includes(t)) return 0;
  }

  let score = 10;
  if (food.source === "custom") score += 25;
  if (CORE_BY_ID.has(food.id)) score += 18;
  const q = rawQuery.trim().toLowerCase();
  if (name === q) score += 120;
  else if (name.startsWith(q)) score += 60;
  else if (name.split(/[,\s]+/)[0] === tokens[0]) score += 35;

  // Prefer concise whole-food descriptions over verbose prepared composites when searching generic terms.
  score += Math.max(0, 35 - Math.floor(name.length / 3));
  if (/\b(cooked|raw|plain)\b/.test(name)) score += 6;
  return score;
}

export function searchLocalFoods(
  query: string,
  customFoods: CustomFood[] = [],
  limit = 40,
  catalog: FoodItem[] = fullUsdaFoods || CORE_FOODS
): FoodItem[] {
  const customItems = customFoods.map(customFoodToFoodItem);
  const tokens = tokenize(query);
  const combined = [...customItems, ...catalog];
  if (!tokens.length) {
    return [...customItems, ...CORE_FOODS].slice(0, limit);
  }
  const scored: Array<{ food: FoodItem; score: number }> = [];
  const seen = new Set<string>();
  for (const food of combined) {
    if (seen.has(food.id)) continue;
    const score = scoreFood(food, tokens, query);
    if (score > 0) {
      seen.add(food.id);
      scored.push({ food, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.food.name.length - b.food.name.length);
  return scored.slice(0, limit).map((s) => s.food);
}

export function findLocalFood(queryOrId: string, customFoods: CustomFood[] = []): FoodItem | undefined {
  const trimmed = queryOrId.trim();
  if (!trimmed) return undefined;
  const customMatch = customFoods.find((c) => c.id === trimmed || c.name.toLowerCase() === trimmed.toLowerCase());
  if (customMatch) return customFoodToFoodItem(customMatch);
  const byId = CORE_BY_ID.get(trimmed) || fullUsdaFoods?.find((f) => f.id === trimmed);
  if (byId) return byId;
  return searchLocalFoods(trimmed, customFoods, 1)[0];
}

// ---- Live Open Food Facts & Barcode Normalization ----

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

function parseServingGrams(product: any): FoodPortion[] {
  const portions: FoodPortion[] = [];
  const sq = Number(product?.serving_quantity);
  const ss = typeof product?.serving_size === "string" ? product.serving_size.trim() : "";
  if (Number.isFinite(sq) && sq > 0 && sq <= 5000) {
    portions.push({ label: ss || `1 serving (${round(sq, 1)} g)`, grams: round(sq, 1) });
  } else if (ss) {
    const m = ss.match(/(\d+(?:\.\d+)?)\s*(g|ml|oz)\b/i);
    if (m) {
      const val = Number(m[1]);
      const unit = m[2].toLowerCase();
      const grams = unit === "oz" ? val * 28.35 : val;
      if (grams > 0 && grams <= 5000) portions.push({ label: ss, grams: round(grams, 1) });
    }
  }
  return ensureStandardPortions(portions);
}

function offToNutrientsPer100g(n: Record<string, any> | undefined): NutrientMap | null {
  if (!n || typeof n !== "object") return null;
  const num = (k: string): number | undefined => {
    const v = n[k];
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
  };
  let calories = num("energy-kcal_100g");
  if (calories === undefined) {
    const kj = num("energy_100g") ?? num("energy-kj_100g");
    if (kj !== undefined) calories = kj / 4.184;
  }
  const proteinG = num("proteins_100g");
  const carbsG = num("carbohydrates_100g");
  const fatG = num("fat_100g");
  if (calories === undefined && proteinG === undefined && carbsG === undefined && fatG === undefined) return null;
  if (calories === undefined) calories = (proteinG || 0) * 4 + (carbsG || 0) * 4 + (fatG || 0) * 9;

  // OFF stores *_100g mass fields in grams per 100g.
  const sodiumG = num("sodium_100g") ?? (num("salt_100g") !== undefined ? num("salt_100g")! * 0.4 : undefined);

  const raw: NutrientMap = {
    calories: round(calories, 1),
    proteinG,
    carbsG,
    fatG,
    fiberG: num("fiber_100g"),
    sugarG: num("sugars_100g"),
    addedSugarG: num("added-sugars_100g"),
    saturatedFatG: num("saturated-fat_100g"),
    monounsaturatedFatG: num("monounsaturated-fat_100g"),
    polyunsaturatedFatG: num("polyunsaturated-fat_100g"),
    transFatG: num("trans-fat_100g"),
    cholesterolMg: num("cholesterol_100g") !== undefined ? num("cholesterol_100g")! * 1000 : undefined,
    sodiumMg: sodiumG !== undefined ? sodiumG * 1000 : undefined,
    potassiumMg: num("potassium_100g") !== undefined ? num("potassium_100g")! * 1000 : undefined,
    calciumMg: num("calcium_100g") !== undefined ? num("calcium_100g")! * 1000 : undefined,
    ironMg: num("iron_100g") !== undefined ? num("iron_100g")! * 1000 : undefined,
    magnesiumMg: num("magnesium_100g") !== undefined ? num("magnesium_100g")! * 1000 : undefined,
    phosphorusMg: num("phosphorus_100g") !== undefined ? num("phosphorus_100g")! * 1000 : undefined,
    zincMg: num("zinc_100g") !== undefined ? num("zinc_100g")! * 1000 : undefined,
    copperMg: num("copper_100g") !== undefined ? num("copper_100g")! * 1000 : undefined,
    manganeseMg: num("manganese_100g") !== undefined ? num("manganese_100g")! * 1000 : undefined,
    seleniumMcg: num("selenium_100g") !== undefined ? num("selenium_100g")! * 1_000_000 : undefined,
    vitaminAMcg: num("vitamin-a_100g") !== undefined ? num("vitamin-a_100g")! * 1_000_000 : undefined,
    vitaminCMg: num("vitamin-c_100g") !== undefined ? num("vitamin-c_100g")! * 1000 : undefined,
    vitaminDMcg: num("vitamin-d_100g") !== undefined ? num("vitamin-d_100g")! * 1_000_000 : undefined,
    vitaminEMg: num("vitamin-e_100g") !== undefined ? num("vitamin-e_100g")! * 1000 : undefined,
    vitaminKMcg: num("vitamin-k_100g") !== undefined ? num("vitamin-k_100g")! * 1_000_000 : undefined,
    vitaminB1Mg: num("vitamin-b1_100g") !== undefined ? num("vitamin-b1_100g")! * 1000 : undefined,
    vitaminB2Mg: num("vitamin-b2_100g") !== undefined ? num("vitamin-b2_100g")! * 1000 : undefined,
    vitaminB3Mg: num("vitamin-pp_100g") !== undefined ? num("vitamin-pp_100g")! * 1000 : undefined,
    vitaminB5Mg: num("pantothenic-acid_100g") !== undefined ? num("pantothenic-acid_100g")! * 1000 : undefined,
    vitaminB6Mg: num("vitamin-b6_100g") !== undefined ? num("vitamin-b6_100g")! * 1000 : undefined,
    vitaminB9Mcg: num("vitamin-b9_100g") !== undefined ? num("vitamin-b9_100g")! * 1_000_000 : undefined,
    vitaminB12Mcg: num("vitamin-b12_100g") !== undefined ? num("vitamin-b12_100g")! * 1_000_000 : undefined,
    caffeineMg: num("caffeine_100g") !== undefined ? num("caffeine_100g")! * 1000 : undefined,
    alcoholG: num("alcohol_100g"),
  };
  return cleanNutrientMap(raw);
}

function offProductToFoodItem(p: any): FoodItem | null {
  const name = String(p?.product_name || p?.product_name_en || "").trim();
  const code = String(p?.code || p?._id || "").trim();
  if (!name || !code) return null;
  const nut = offToNutrientsPer100g(p.nutriments);
  if (!nut) return null;
  const rawBrand = Array.isArray(p.brands) ? p.brands[0] : p.brands;
  const brand = typeof rawBrand === "string"
    ? rawBrand.replace(/^[a-z]{2}:/i, "").replace(/-/g, " ").trim()
    : undefined;
  return {
    id: `off-${code}`,
    name,
    ...(brand ? { brand } : {}),
    category: "Packaged & Branded",
    barcode: code,
    source: "openfoodfacts",
    nutrientsPer100g: nut,
    portions: parseServingGrams(p),
  };
}

const searchCache = new Map<string, FoodItem[]>();

export async function lookupBarcodeOpenFoodFacts(barcode: string, signal?: AbortSignal): Promise<FoodItem | null> {
  const clean = barcode.replace(/\D/g, "");
  if (clean.length < 6 || clean.length > 14) return null;
  const cacheKey = `barcode:${clean}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached[0] || null;
  try {
    const res = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(clean)}.json?fields=code,product_name,product_name_en,brands,serving_size,serving_quantity,nutriments`,
      { signal }
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.product) return null;
    const item = offProductToFoodItem(data.product);
    if (item) searchCache.set(cacheKey, [item]);
    return item;
  } catch {
    return null;
  }
}

/** Searches Open Food Facts (3M+ global packaged/branded foods) via Search-a-licious with CGI fallback. */
export async function searchOpenFoodFacts(query: string, signal?: AbortSignal, limit = 24): Promise<FoodItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const cacheKey = `off:${q.toLowerCase()}`;
  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  if (/^\d{8,14}$/.test(q.replace(/\s+/g, ""))) {
    const item = await lookupBarcodeOpenFoodFacts(q, signal);
    return item ? [item] : [];
  }

  try {
    const fields = "code,product_name,product_name_en,brands,serving_size,serving_quantity,nutriments";
    const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(q)}&page_size=${limit}&fields=${fields}`;
    const res = await fetch(url, { signal });
    if (res.ok) {
      const data = await res.json();
      const hits = Array.isArray(data?.hits) ? data.hits : [];
      const items = hits.map(offProductToFoodItem).filter((x: FoodItem | null): x is FoodItem => !!x);
      if (items.length > 0) {
        searchCache.set(cacheKey, items);
        return items;
      }
    }
  } catch (e) {
    if (signal?.aborted) throw e;
  }

  // Fallback to classic Open Food Facts search endpoint
  try {
    const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=${limit}&fields=code,product_name,product_name_en,brands,serving_size,serving_quantity,nutriments`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];
    const data = await res.json();
    const products = Array.isArray(data?.products) ? data.products : [];
    const items = products.map(offProductToFoodItem).filter((x: FoodItem | null): x is FoodItem => !!x);
    searchCache.set(cacheKey, items);
    return items;
  } catch (e) {
    if (signal?.aborted) throw e;
    return [];
  }
}

export type FoodSearchScope = "all" | "usda" | "branded" | "custom";

export async function searchAllFoods(
  query: string,
  options: { customFoods?: CustomFood[]; scope?: FoodSearchScope; signal?: AbortSignal; limit?: number } = {}
): Promise<{ local: FoodItem[]; remote: FoodItem[] }> {
  const { customFoods = [], scope = "all", signal, limit = 30 } = options;
  const catalog = await loadFullUsdaDatabase();

  let local: FoodItem[] = [];
  if (scope === "custom") {
    local = searchLocalFoods(query, customFoods, limit, []);
  } else if (scope === "usda") {
    local = searchLocalFoods(query, [], limit, catalog);
  } else if (scope === "all") {
    local = searchLocalFoods(query, customFoods, limit, catalog);
  }

  let remote: FoodItem[] = [];
  if ((scope === "all" || scope === "branded") && query.trim().length >= 2) {
    remote = await searchOpenFoodFacts(query, signal, 24);
  }

  return { local, remote };
}
