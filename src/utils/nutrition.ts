import type {
  CustomFood,
  FoodItem,
  FoodPortion,
  HealthDay,
  HealthProfile,
  MealSlot,
  NutrientMap,
  NutritionGoals,
  NutritionLog,
} from "../types";
import { isHealthDate } from "./health";
import { addDays } from "./trainingBase";

export type NutrientKey = keyof NutrientMap;
export type NutrientGroup = "macros" | "lipids" | "minerals" | "vitamins" | "other";

export interface NutrientDef {
  key: NutrientKey;
  label: string;
  shortLabel: string;
  unit: "kcal" | "g" | "mg" | "mcg";
  group: NutrientGroup;
  decimals: number;
  /** Standard daily target/RDA (adult default). Female-specific value overrides when sex === 'female'. */
  defaultTarget?: number;
  femaleTarget?: number;
  /** True when the target is an upper limit (e.g. sodium, sugar, saturated fat, cholesterol). */
  isLimit?: boolean;
}

export const NUTRIENTS: NutrientDef[] = [
  // Macros
  { key: "calories", label: "Calories", shortLabel: "Cal", unit: "kcal", group: "macros", decimals: 0, defaultTarget: 2000 },
  { key: "proteinG", label: "Protein", shortLabel: "Protein", unit: "g", group: "macros", decimals: 1, defaultTarget: 150 },
  { key: "carbsG", label: "Carbohydrates", shortLabel: "Carbs", unit: "g", group: "macros", decimals: 1, defaultTarget: 225 },
  { key: "fatG", label: "Total Fat", shortLabel: "Fat", unit: "g", group: "macros", decimals: 1, defaultTarget: 65 },
  { key: "fiberG", label: "Dietary Fiber", shortLabel: "Fiber", unit: "g", group: "macros", decimals: 1, defaultTarget: 34, femaleTarget: 28 },
  { key: "sugarG", label: "Total Sugars", shortLabel: "Sugar", unit: "g", group: "macros", decimals: 1, defaultTarget: 50, isLimit: true },
  { key: "addedSugarG", label: "Added Sugars", shortLabel: "Added Sugar", unit: "g", group: "macros", decimals: 1, defaultTarget: 36, femaleTarget: 25, isLimit: true },
  // Lipids & Cholesterol
  { key: "saturatedFatG", label: "Saturated Fat", shortLabel: "Sat Fat", unit: "g", group: "lipids", decimals: 1, defaultTarget: 22, isLimit: true },
  { key: "monounsaturatedFatG", label: "Monounsaturated Fat", shortLabel: "MUFA", unit: "g", group: "lipids", decimals: 1 },
  { key: "polyunsaturatedFatG", label: "Polyunsaturated Fat", shortLabel: "PUFA", unit: "g", group: "lipids", decimals: 1 },
  { key: "transFatG", label: "Trans Fat", shortLabel: "Trans Fat", unit: "g", group: "lipids", decimals: 2, defaultTarget: 2, isLimit: true },
  { key: "cholesterolMg", label: "Cholesterol", shortLabel: "Chol", unit: "mg", group: "lipids", decimals: 0, defaultTarget: 300, isLimit: true },
  // Minerals
  { key: "sodiumMg", label: "Sodium", shortLabel: "Sodium", unit: "mg", group: "minerals", decimals: 0, defaultTarget: 2300, isLimit: true },
  { key: "potassiumMg", label: "Potassium", shortLabel: "Potassium", unit: "mg", group: "minerals", decimals: 0, defaultTarget: 3400, femaleTarget: 2600 },
  { key: "calciumMg", label: "Calcium", shortLabel: "Calcium", unit: "mg", group: "minerals", decimals: 0, defaultTarget: 1000 },
  { key: "ironMg", label: "Iron", shortLabel: "Iron", unit: "mg", group: "minerals", decimals: 1, defaultTarget: 8, femaleTarget: 18 },
  { key: "magnesiumMg", label: "Magnesium", shortLabel: "Magnesium", unit: "mg", group: "minerals", decimals: 0, defaultTarget: 420, femaleTarget: 320 },
  { key: "phosphorusMg", label: "Phosphorus", shortLabel: "Phosphorus", unit: "mg", group: "minerals", decimals: 0, defaultTarget: 700 },
  { key: "zincMg", label: "Zinc", shortLabel: "Zinc", unit: "mg", group: "minerals", decimals: 1, defaultTarget: 11, femaleTarget: 8 },
  { key: "copperMg", label: "Copper", shortLabel: "Copper", unit: "mg", group: "minerals", decimals: 2, defaultTarget: 0.9 },
  { key: "manganeseMg", label: "Manganese", shortLabel: "Manganese", unit: "mg", group: "minerals", decimals: 2, defaultTarget: 2.3, femaleTarget: 1.8 },
  { key: "seleniumMcg", label: "Selenium", shortLabel: "Selenium", unit: "mcg", group: "minerals", decimals: 1, defaultTarget: 55 },
  // Vitamins
  { key: "vitaminAMcg", label: "Vitamin A", shortLabel: "Vit A", unit: "mcg", group: "vitamins", decimals: 0, defaultTarget: 900, femaleTarget: 700 },
  { key: "vitaminCMg", label: "Vitamin C", shortLabel: "Vit C", unit: "mg", group: "vitamins", decimals: 1, defaultTarget: 90, femaleTarget: 75 },
  { key: "vitaminDMcg", label: "Vitamin D", shortLabel: "Vit D", unit: "mcg", group: "vitamins", decimals: 1, defaultTarget: 15 },
  { key: "vitaminEMg", label: "Vitamin E", shortLabel: "Vit E", unit: "mg", group: "vitamins", decimals: 1, defaultTarget: 15 },
  { key: "vitaminKMcg", label: "Vitamin K", shortLabel: "Vit K", unit: "mcg", group: "vitamins", decimals: 1, defaultTarget: 120, femaleTarget: 90 },
  { key: "vitaminB1Mg", label: "Thiamin (B1)", shortLabel: "Vit B1", unit: "mg", group: "vitamins", decimals: 2, defaultTarget: 1.2, femaleTarget: 1.1 },
  { key: "vitaminB2Mg", label: "Riboflavin (B2)", shortLabel: "Vit B2", unit: "mg", group: "vitamins", decimals: 2, defaultTarget: 1.3, femaleTarget: 1.1 },
  { key: "vitaminB3Mg", label: "Niacin (B3)", shortLabel: "Vit B3", unit: "mg", group: "vitamins", decimals: 1, defaultTarget: 16, femaleTarget: 14 },
  { key: "vitaminB5Mg", label: "Pantothenic Acid (B5)", shortLabel: "Vit B5", unit: "mg", group: "vitamins", decimals: 2, defaultTarget: 5 },
  { key: "vitaminB6Mg", label: "Vitamin B6", shortLabel: "Vit B6", unit: "mg", group: "vitamins", decimals: 2, defaultTarget: 1.3 },
  { key: "vitaminB9Mcg", label: "Folate (B9)", shortLabel: "Folate", unit: "mcg", group: "vitamins", decimals: 0, defaultTarget: 400 },
  { key: "vitaminB12Mcg", label: "Vitamin B12", shortLabel: "Vit B12", unit: "mcg", group: "vitamins", decimals: 2, defaultTarget: 2.4 },
  { key: "cholineMg", label: "Choline", shortLabel: "Choline", unit: "mg", group: "vitamins", decimals: 0, defaultTarget: 550, femaleTarget: 425 },
  // Other
  { key: "waterG", label: "Water from food", shortLabel: "Food Water", unit: "g", group: "other", decimals: 0 },
  { key: "caffeineMg", label: "Caffeine", shortLabel: "Caffeine", unit: "mg", group: "other", decimals: 0, defaultTarget: 400, isLimit: true },
  { key: "alcoholG", label: "Alcohol", shortLabel: "Alcohol", unit: "g", group: "other", decimals: 1 },
];

export const NUTRIENT_KEYS = NUTRIENTS.map((n) => n.key);
export const NUTRIENT_BY_KEY = new Map(NUTRIENTS.map((n) => [n.key, n]));
export const MEAL_SLOTS: Array<{ id: MealSlot; label: string }> = [
  { id: "breakfast", label: "Breakfast" },
  { id: "lunch", label: "Lunch" },
  { id: "dinner", label: "Dinner" },
  { id: "snack", label: "Snacks" },
];

export const DEFAULT_NUTRITION_GOALS: Required<Omit<NutritionGoals, "macroMode">> & { macroMode: "grams" | "percent" } = {
  calories: 2000,
  proteinG: 150,
  carbsG: 200,
  fatG: 67,
  fiberG: 30,
  sugarMaxG: 50,
  saturatedFatMaxG: 22,
  sodiumMaxMg: 2300,
  potassiumMg: 3400,
  cholesterolMaxMg: 300,
  waterMl: 2500,
  macroMode: "grams",
};

const roundN = (v: number, decimals: number) => {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
};

export function formatNutrientValue(key: NutrientKey, value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return "—";
  const def = NUTRIENT_BY_KEY.get(key);
  const d = def?.decimals ?? 1;
  const rounded = roundN(value, d);
  return rounded >= 1000 && d === 0 ? Math.round(rounded).toLocaleString() : String(rounded);
}

export function cleanNutrientMap(raw: unknown): NutrientMap {
  const out: NutrientMap = {};
  if (!raw || typeof raw !== "object") return out;
  const obj = raw as Record<string, unknown>;
  for (const def of NUTRIENTS) {
    const val = obj[def.key];
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0 || val > 500000) continue;
    if (val === 0 && def.key !== "calories") continue;
    out[def.key] = roundN(val, def.key === "calories" ? 1 : Math.max(2, def.decimals));
  }
  return out;
}

export function scaleNutrients(per100g: NutrientMap, grams: number): NutrientMap {
  const factor = Math.max(0, grams) / 100;
  const out: NutrientMap = {};
  for (const def of NUTRIENTS) {
    const base = per100g[def.key];
    if (typeof base !== "number" || !Number.isFinite(base) || base < 0) continue;
    const scaled = base * factor;
    if (scaled === 0 && def.key !== "calories") continue;
    out[def.key] = roundN(scaled, def.key === "calories" ? 1 : Math.max(2, def.decimals));
  }
  return out;
}

export function sumNutrients(logs: NutritionLog[]): NutrientMap {
  const totals: Record<string, number> = {};
  for (const log of logs) {
    for (const def of NUTRIENTS) {
      const val = log.nutrients[def.key];
      if (typeof val === "number" && Number.isFinite(val) && val > 0) {
        totals[def.key] = (totals[def.key] || 0) + val;
      }
    }
  }
  const out: NutrientMap = {};
  for (const def of NUTRIENTS) {
    const v = totals[def.key];
    if (v !== undefined) out[def.key] = roundN(v, def.key === "calories" ? 0 : Math.max(1, def.decimals));
  }
  if (out.calories === undefined && logs.length > 0) out.calories = 0;
  return out;
}

export function normalizePortions(raw: unknown): FoodPortion[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: FoodPortion[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const label = typeof obj.label === "string" ? obj.label.trim().slice(0, 64) : "";
    const grams = typeof obj.grams === "number" && Number.isFinite(obj.grams) && obj.grams > 0 && obj.grams <= 10000 ? roundN(obj.grams, 2) : undefined;
    if (!label || !grams) continue;
    const key = `${label.toLowerCase()}|${grams}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ label, grams });
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizeNutritionGoals(raw: unknown): NutritionGoals | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const g = raw as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, dec = 0) =>
    typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? roundN(v, dec) : undefined;
  const out: NutritionGoals = {};
  const calories = num(g.calories, 400, 12000);
  const proteinG = num(g.proteinG, 10, 800, 1);
  const carbsG = num(g.carbsG, 0, 1500, 1);
  const fatG = num(g.fatG, 5, 500, 1);
  const fiberG = num(g.fiberG, 0, 200, 1);
  const sugarMaxG = num(g.sugarMaxG, 0, 500, 1);
  const saturatedFatMaxG = num(g.saturatedFatMaxG, 0, 250, 1);
  const sodiumMaxMg = num(g.sodiumMaxMg, 200, 15000);
  const potassiumMg = num(g.potassiumMg, 200, 15000);
  const cholesterolMaxMg = num(g.cholesterolMaxMg, 0, 3000);
  const waterMl = num(g.waterMl, 250, 12000);
  if (calories !== undefined) out.calories = calories;
  if (proteinG !== undefined) out.proteinG = proteinG;
  if (carbsG !== undefined) out.carbsG = carbsG;
  if (fatG !== undefined) out.fatG = fatG;
  if (fiberG !== undefined) out.fiberG = fiberG;
  if (sugarMaxG !== undefined) out.sugarMaxG = sugarMaxG;
  if (saturatedFatMaxG !== undefined) out.saturatedFatMaxG = saturatedFatMaxG;
  if (sodiumMaxMg !== undefined) out.sodiumMaxMg = sodiumMaxMg;
  if (potassiumMg !== undefined) out.potassiumMg = potassiumMg;
  if (cholesterolMaxMg !== undefined) out.cholesterolMaxMg = cholesterolMaxMg;
  if (waterMl !== undefined) out.waterMl = waterMl;
  if (g.macroMode === "grams" || g.macroMode === "percent") out.macroMode = g.macroMode;
  return Object.keys(out).length ? out : undefined;
}

const VALID_MEALS = new Set<MealSlot>(["breakfast", "lunch", "dinner", "snack"]);
const VALID_SOURCES = new Set(["usda", "openfoodfacts", "builtin", "custom"]);

export function normalizeNutritionLog(raw: unknown): NutritionLog | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 180) : "";
  if (!id || !isHealthDate(r.date)) return undefined;
  const meal: MealSlot = VALID_MEALS.has(r.meal as MealSlot) ? (r.meal as MealSlot) : "snack";
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 200) : "";
  if (!name) return undefined;
  const amount = typeof r.amount === "number" && Number.isFinite(r.amount) && r.amount > 0 && r.amount <= 50000 ? roundN(r.amount, 2) : 1;
  const grams = typeof r.grams === "number" && Number.isFinite(r.grams) && r.grams > 0 && r.grams <= 50000 ? roundN(r.grams, 2) : 100;
  const unit = typeof r.unit === "string" && r.unit.trim() ? r.unit.trim().slice(0, 64) : "g";
  const foodId = typeof r.foodId === "string" && r.foodId.trim() ? r.foodId.trim().slice(0, 120) : `food-${id}`;
  const source = VALID_SOURCES.has(String(r.source)) ? (r.source as NutritionLog["source"]) : "custom";
  const nutrients = cleanNutrientMap(r.nutrients);
  if (nutrients.calories === undefined) {
    const est = (nutrients.proteinG || 0) * 4 + (nutrients.carbsG || 0) * 4 + (nutrients.fatG || 0) * 9;
    nutrients.calories = roundN(est, 1);
  }
  const now = new Date().toISOString();
  const out: NutritionLog = {
    id,
    date: r.date,
    meal,
    foodId,
    name,
    source,
    amount,
    unit,
    grams,
    nutrients,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : now,
  };
  if (typeof r.brand === "string" && r.brand.trim()) out.brand = r.brand.trim().slice(0, 120);
  if (r.per100g && typeof r.per100g === "object") {
    const p100 = cleanNutrientMap(r.per100g);
    if (Object.keys(p100).length) out.per100g = p100;
  }
  const portions = normalizePortions(r.portions);
  if (portions.length) out.portions = portions;
  if (typeof r.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time)) out.time = r.time;
  if (typeof r.note === "string" && r.note.trim()) out.note = r.note.trim().slice(0, 1000);
  return out;
}

export function normalizeNutritionLogs(raw: unknown): NutritionLog[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: NutritionLog[] = [];
  for (const item of raw) {
    const log = normalizeNutritionLog(item);
    if (!log || seen.has(log.id)) continue;
    seen.add(log.id);
    out.push(log);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

export function normalizeCustomFood(raw: unknown): CustomFood | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && r.id.trim() ? r.id.trim().slice(0, 180) : "";
  const name = typeof r.name === "string" ? r.name.trim().slice(0, 160) : "";
  if (!id || !name) return undefined;
  const servingLabel = typeof r.servingLabel === "string" && r.servingLabel.trim() ? r.servingLabel.trim().slice(0, 64) : "1 serving";
  const servingGrams = typeof r.servingGrams === "number" && Number.isFinite(r.servingGrams) && r.servingGrams > 0 && r.servingGrams <= 10000 ? roundN(r.servingGrams, 2) : 100;
  const nutrientsPer100g = cleanNutrientMap(r.nutrientsPer100g);
  if (nutrientsPer100g.calories === undefined) nutrientsPer100g.calories = 0;
  const now = new Date().toISOString();
  const out: CustomFood = {
    id,
    name,
    servingLabel,
    servingGrams,
    nutrientsPer100g,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : now,
  };
  if (typeof r.brand === "string" && r.brand.trim()) out.brand = r.brand.trim().slice(0, 120);
  if (typeof r.category === "string" && r.category.trim()) out.category = r.category.trim().slice(0, 80);
  if (typeof r.barcode === "string" && r.barcode.trim()) out.barcode = r.barcode.trim().slice(0, 40);
  const portions = normalizePortions(r.portions);
  if (portions.length) out.portions = portions;
  if (r.favorite === true) out.favorite = true;
  return out;
}

export function normalizeCustomFoods(raw: unknown): CustomFood[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomFood[] = [];
  for (const item of raw) {
    const f = normalizeCustomFood(item);
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push(f);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export function customFoodToFoodItem(food: CustomFood): FoodItem {
  const portions: FoodPortion[] = [
    { label: food.servingLabel, grams: food.servingGrams },
    ...(food.portions || []),
  ];
  return {
    id: food.id,
    name: food.name,
    brand: food.brand,
    category: food.category || "Custom Food",
    barcode: food.barcode,
    source: "custom",
    nutrientsPer100g: food.nutrientsPer100g,
    portions: ensureStandardPortions(portions),
  };
}

export function ensureStandardPortions(portions: FoodPortion[]): FoodPortion[] {
  const out: FoodPortion[] = [];
  const seen = new Set<string>();
  const add = (label: string, grams: number) => {
    const k = `${label.toLowerCase()}|${roundN(grams, 2)}`;
    if (!seen.has(k) && grams > 0) {
      seen.add(k);
      out.push({ label, grams: roundN(grams, 2) });
    }
  };
  for (const p of portions) add(p.label, p.grams);
  add("100 g", 100);
  add("g", 1);
  add("oz", 28.35);
  return out;
}

export interface EffectiveTargets {
  calories: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  fiberG: number;
  sugarMaxG: number;
  saturatedFatMaxG: number;
  sodiumMaxMg: number;
  potassiumMg: number;
  cholesterolMaxMg: number;
  waterMl: number;
  nutrients: Partial<Record<NutrientKey, number>>;
}

export function effectiveNutritionTargets(profile?: HealthProfile): EffectiveTargets {
  const g = profile?.nutrition || {};
  const female = profile?.sex === "female";
  const calories = g.calories ?? DEFAULT_NUTRITION_GOALS.calories;
  const proteinG = g.proteinG ?? DEFAULT_NUTRITION_GOALS.proteinG;
  const carbsG = g.carbsG ?? DEFAULT_NUTRITION_GOALS.carbsG;
  const fatG = g.fatG ?? DEFAULT_NUTRITION_GOALS.fatG;
  const fiberG = g.fiberG ?? (female ? 28 : 34);
  const sugarMaxG = g.sugarMaxG ?? DEFAULT_NUTRITION_GOALS.sugarMaxG;
  const saturatedFatMaxG = g.saturatedFatMaxG ?? DEFAULT_NUTRITION_GOALS.saturatedFatMaxG;
  const sodiumMaxMg = g.sodiumMaxMg ?? DEFAULT_NUTRITION_GOALS.sodiumMaxMg;
  const potassiumMg = g.potassiumMg ?? (female ? 2600 : 3400);
  const cholesterolMaxMg = g.cholesterolMaxMg ?? DEFAULT_NUTRITION_GOALS.cholesterolMaxMg;
  const waterMl = g.waterMl ?? DEFAULT_NUTRITION_GOALS.waterMl;

  const nutrients: Partial<Record<NutrientKey, number>> = {};
  for (const def of NUTRIENTS) {
    const fallback = female && def.femaleTarget !== undefined ? def.femaleTarget : def.defaultTarget;
    if (fallback !== undefined) nutrients[def.key] = fallback;
  }
  nutrients.calories = calories;
  nutrients.proteinG = proteinG;
  nutrients.carbsG = carbsG;
  nutrients.fatG = fatG;
  nutrients.fiberG = fiberG;
  nutrients.sugarG = sugarMaxG;
  nutrients.saturatedFatG = saturatedFatMaxG;
  nutrients.sodiumMg = sodiumMaxMg;
  nutrients.potassiumMg = potassiumMg;
  nutrients.cholesterolMg = cholesterolMaxMg;

  return {
    calories,
    proteinG,
    carbsG,
    fatG,
    fiberG,
    sugarMaxG,
    saturatedFatMaxG,
    sodiumMaxMg,
    potassiumMg,
    cholesterolMaxMg,
    waterMl,
    nutrients,
  };
}

export type TdeeActivity = "sedentary" | "light" | "moderate" | "active" | "very_active";
export type TdeeGoal = "lose_fast" | "lose" | "maintain" | "gain" | "gain_fast";

const ACTIVITY_MULT: Record<TdeeActivity, number> = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  active: 1.725,
  very_active: 1.9,
};
const GOAL_DELTA: Record<TdeeGoal, number> = {
  lose_fast: -650,
  lose: -400,
  maintain: 0,
  gain: 300,
  gain_fast: 500,
};

export function calculateTdeeGoals(opts: {
  weightKg: number;
  heightCm: number;
  age: number;
  sex: "male" | "female";
  activity: TdeeActivity;
  goal: TdeeGoal;
}): { bmr: number; tdee: number; calories: number; proteinG: number; carbsG: number; fatG: number; fiberG: number } {
  // Mifflin-St Jeor equation
  const base = 10 * opts.weightKg + 6.25 * opts.heightCm - 5 * opts.age + (opts.sex === "male" ? 5 : -161);
  const bmr = Math.round(base);
  const tdee = Math.round(base * ACTIVITY_MULT[opts.activity]);
  const calories = Math.max(1200, Math.round((tdee + GOAL_DELTA[opts.goal]) / 10) * 10);
  // 2.0 g/kg protein on cut/recomp, 1.8 g/kg otherwise, clamped cleanly
  const proteinPerKg = opts.goal.startsWith("lose") ? 2.0 : 1.8;
  const proteinG = Math.round(Math.min(calories * 0.4 / 4, Math.max(60, opts.weightKg * proteinPerKg)));
  const fatG = Math.round((calories * 0.28) / 9);
  const remainingKcal = Math.max(0, calories - proteinG * 4 - fatG * 9);
  const carbsG = Math.round(remainingKcal / 4);
  const fiberG = Math.round((calories / 1000) * 14);
  return { bmr, tdee, calories, proteinG, carbsG, fatG, fiberG };
}

export interface NutrientProgress {
  def: NutrientDef;
  value: number;
  target?: number;
  pct?: number;
  status: "met" | "progress" | "over" | "none";
  contributors: Array<{ id: string; name: string; meal: MealSlot; amount: number }>;
}

export interface DailyNutritionSummary {
  date: string;
  logs: NutritionLog[];
  totals: NutrientMap;
  netCarbsG: number;
  targets: EffectiveTargets;
  macroEnergyPct: { protein: number; carbs: number; fat: number };
  byMeal: Record<MealSlot, { logs: NutritionLog[]; totals: NutrientMap }>;
  progress: NutrientProgress[];
  calorieBalance: { consumed: number; target: number; remaining: number; pct: number };
}

export function dailyNutritionSummary(
  logs: NutritionLog[],
  date: string,
  profile?: HealthProfile
): DailyNutritionSummary {
  const dayLogs = logs.filter((l) => l.date === date);
  const totals = sumNutrients(dayLogs);
  const targets = effectiveNutritionTargets(profile);

  const byMeal: Record<MealSlot, { logs: NutritionLog[]; totals: NutrientMap }> = {
    breakfast: { logs: [], totals: {} },
    lunch: { logs: [], totals: {} },
    dinner: { logs: [], totals: {} },
    snack: { logs: [], totals: {} },
  };
  for (const l of dayLogs) byMeal[l.meal].logs.push(l);
  for (const m of MEAL_SLOTS) byMeal[m.id].totals = sumNutrients(byMeal[m.id].logs);

  const pCal = (totals.proteinG || 0) * 4;
  const cCal = (totals.carbsG || 0) * 4;
  const fCal = (totals.fatG || 0) * 9;
  const macroTotalCal = pCal + cCal + fCal;
  const macroEnergyPct = macroTotalCal > 0
    ? {
        protein: Math.round((pCal / macroTotalCal) * 100),
        carbs: Math.round((cCal / macroTotalCal) * 100),
        fat: Math.round((fCal / macroTotalCal) * 100),
      }
    : { protein: 0, carbs: 0, fat: 0 };

  const progress: NutrientProgress[] = NUTRIENTS.map((def) => {
    const value = totals[def.key] || 0;
    const target = targets.nutrients[def.key];
    const pct = target && target > 0 ? Math.round((value / target) * 100) : undefined;
    let status: NutrientProgress["status"] = "none";
    if (target && target > 0) {
      if (def.isLimit) status = value > target ? "over" : value >= target * 0.85 ? "progress" : "met";
      else status = value >= target ? "met" : "progress";
    }
    const contributors = dayLogs
      .map((l) => ({ id: l.id, name: l.name, meal: l.meal, amount: l.nutrients[def.key] || 0 }))
      .filter((c) => c.amount > 0)
      .sort((a, b) => b.amount - a.amount);
    return { def, value, target, pct, status, contributors };
  });

  const consumed = Math.round(totals.calories || 0);
  const target = targets.calories;
  const netCarbsG = roundN(Math.max(0, (totals.carbsG || 0) - (totals.fiberG || 0)), 1);

  return {
    date,
    logs: dayLogs,
    totals,
    netCarbsG,
    targets,
    macroEnergyPct,
    byMeal,
    progress,
    calorieBalance: {
      consumed,
      target,
      remaining: target - consumed,
      pct: target > 0 ? Math.round((consumed / target) * 100) : 0,
    },
  };
}

export interface NutritionDayPoint {
  date: string;
  calories?: number;
  proteinG?: number;
  carbsG?: number;
  fatG?: number;
  fiberG?: number;
  sugarG?: number;
  sodiumMg?: number;
  logged: boolean;
}

export function nutritionTrends(
  logs: NutritionLog[],
  rangeDays: number,
  endDate: string,
  profile?: HealthProfile
): {
  series: NutritionDayPoint[];
  loggedDays: number;
  streak: number;
  avgCalories?: number;
  avgProteinG?: number;
  avgCarbsG?: number;
  avgFatG?: number;
  avgFiberG?: number;
  avgSodiumMg?: number;
  onTargetDays: number;
  proteinHitDays: number;
} {
  const byDate = new Map<string, NutritionLog[]>();
  for (const l of logs) {
    const arr = byDate.get(l.date) || [];
    arr.push(l);
    byDate.set(l.date, arr);
  }
  const targets = effectiveNutritionTargets(profile);
  const start = addDays(endDate, -(rangeDays - 1));
  const series: NutritionDayPoint[] = [];
  for (let d = start; d <= endDate; d = addDays(d, 1)) {
    const dayLogs = byDate.get(d);
    if (!dayLogs?.length) {
      series.push({ date: d, logged: false });
      continue;
    }
    const t = sumNutrients(dayLogs);
    series.push({
      date: d,
      logged: true,
      calories: Math.round(t.calories || 0),
      proteinG: roundN(t.proteinG || 0, 1),
      carbsG: roundN(t.carbsG || 0, 1),
      fatG: roundN(t.fatG || 0, 1),
      fiberG: roundN(t.fiberG || 0, 1),
      sugarG: roundN(t.sugarG || 0, 1),
      sodiumMg: Math.round(t.sodiumMg || 0),
    });
  }

  const logged = series.filter((p) => p.logged);
  const avg = (pick: (p: NutritionDayPoint) => number | undefined) => {
    const vals = logged.map(pick).filter((v): v is number => v !== undefined);
    return vals.length ? roundN(vals.reduce((a, b) => a + b, 0) / vals.length, 1) : undefined;
  };

  // Current consecutive logging streak ending at endDate (or yesterday if today isn't logged yet)
  let streak = 0;
  let cursor = byDate.has(endDate) ? endDate : addDays(endDate, -1);
  while (byDate.has(cursor) && streak < 3650) {
    streak++;
    cursor = addDays(cursor, -1);
  }

  const onTargetDays = logged.filter((p) => p.calories !== undefined && Math.abs(p.calories - targets.calories) <= targets.calories * 0.12).length;
  const proteinHitDays = logged.filter((p) => p.proteinG !== undefined && p.proteinG >= targets.proteinG * 0.9).length;

  return {
    series,
    loggedDays: logged.length,
    streak,
    avgCalories: avg((p) => p.calories),
    avgProteinG: avg((p) => p.proteinG),
    avgCarbsG: avg((p) => p.carbsG),
    avgFatG: avg((p) => p.fatG),
    avgFiberG: avg((p) => p.fiberG),
    avgSodiumMg: avg((p) => p.sodiumMg),
    onTargetDays,
    proteinHitDays,
  };
}

export function nutritionSummaryForAssistant(
  logs: NutritionLog[],
  customFoods: CustomFood[],
  healthDays: HealthDay[],
  profile: HealthProfile | undefined,
  date: string
) {
  const summary = dailyNutritionSummary(logs, date, profile);
  const trends = nutritionTrends(logs, 7, date, profile);
  const healthDay = healthDays.find((d) => d.date === date);
  const keyMicros = summary.progress
    .filter((p) => ["fiberG", "sugarG", "saturatedFatG", "sodiumMg", "potassiumMg", "calciumMg", "ironMg", "vitaminCMg", "vitaminDMcg", "vitaminB12Mcg"].includes(p.def.key))
    .map((p) => ({
      key: p.def.key,
      label: p.def.label,
      unit: p.def.unit,
      value: p.value,
      target: p.target,
      pct: p.pct,
      isLimit: !!p.def.isLimit,
    }));

  return {
    date,
    targets: {
      calories: summary.targets.calories,
      proteinG: summary.targets.proteinG,
      carbsG: summary.targets.carbsG,
      fatG: summary.targets.fatG,
      fiberG: summary.targets.fiberG,
      sugarMaxG: summary.targets.sugarMaxG,
      sodiumMaxMg: summary.targets.sodiumMaxMg,
      waterMl: summary.targets.waterMl,
    },
    today: {
      entries: summary.logs.length,
      calories: summary.calorieBalance.consumed,
      caloriesRemaining: summary.calorieBalance.remaining,
      proteinG: summary.totals.proteinG || 0,
      carbsG: summary.totals.carbsG || 0,
      netCarbsG: summary.netCarbsG,
      fatG: summary.totals.fatG || 0,
      fiberG: summary.totals.fiberG || 0,
      sugarG: summary.totals.sugarG || 0,
      sodiumMg: summary.totals.sodiumMg || 0,
      waterMl: healthDay?.metrics.waterMl || 0,
      macroEnergyPct: summary.macroEnergyPct,
      meals: Object.fromEntries(
        MEAL_SLOTS.map((m) => [
          m.id,
          summary.byMeal[m.id].logs.map((l) => ({
            id: l.id,
            name: l.name,
            amount: l.amount,
            unit: l.unit,
            grams: l.grams,
            calories: l.nutrients.calories || 0,
            proteinG: l.nutrients.proteinG || 0,
            carbsG: l.nutrients.carbsG || 0,
            fatG: l.nutrients.fatG || 0,
          })),
        ])
      ),
      keyNutrients: keyMicros,
    },
    last7Days: {
      loggedDays: trends.loggedDays,
      streak: trends.streak,
      avgCalories: trends.avgCalories,
      avgProteinG: trends.avgProteinG,
      avgCarbsG: trends.avgCarbsG,
      avgFatG: trends.avgFatG,
      avgFiberG: trends.avgFiberG,
      avgSodiumMg: trends.avgSodiumMg,
    },
    customFoodsCount: customFoods.length,
  };
}
