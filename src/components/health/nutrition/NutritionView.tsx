import { useMemo, useState } from "react";
import {
  ChevronDown, ChevronRight, Coffee, Copy, Droplets, Edit3, Flame, Moon, Plus, Search, Sparkles, Star, Sun, Target, Trash2, Utensils,
} from "lucide-react";
import type {
  CustomFood, HealthDay, MealSlot, NutritionGoals, NutritionLog, Workspace,
} from "../../../types";
import {
  dailyNutritionSummary, formatNutrientValue, MEAL_SLOTS, type NutrientGroup, nutritionTrends, type NutrientProgress,
} from "../../../utils/nutrition";
import { addDays, type WeightUnit } from "../../../utils/trainingBase";
import type { LengthUnit } from "../../../utils/bodyProgress";
import { TimeChart } from "../HealthCharts";
import { FoodSearchModal } from "./FoodSearchModal";
import { NutritionGoalsModal } from "./NutritionGoalsModal";
import { CustomFoodModal } from "./CustomFoodModal";
import "../../../nutrition.css";

type SubTab = "diary" | "nutrients" | "trends" | "foods";

export interface NutritionViewProps {
  logs: NutritionLog[];
  customFoods: CustomFood[];
  healthDays: HealthDay[];
  workspace: Workspace;
  selectedDate: string;
  today: string;
  unit: WeightUnit;
  lengthUnit: LengthUnit;
  onSaveLog: (log: NutritionLog) => void;
  onSaveLogs: (logs: NutritionLog[]) => void;
  onDeleteLog: (id: string) => void;
  onSaveCustomFood: (food: CustomFood) => void;
  onDeleteCustomFood: (id: string) => void;
  onUpdateNutritionGoals: (goals: NutritionGoals) => void;
  onLogWater: (date: string, nextMl: number) => void;
  onAsk: (prompt: string) => void;
}

const MEAL_ICON = {
  breakfast: Coffee,
  lunch: Sun,
  dinner: Moon,
  snack: Utensils,
};

const GROUP_LABELS: Array<{ id: NutrientGroup; title: string; subtitle: string }> = [
  { id: "macros", title: "Macronutrients & Fiber", subtitle: "Energy, protein, carbs, fats & sugars" },
  { id: "minerals", title: "Minerals & Electrolytes", subtitle: "Sodium, potassium, calcium, iron & trace minerals" },
  { id: "vitamins", title: "Vitamins", subtitle: "Fat-soluble (A, D, E, K) & B-complex + C" },
  { id: "lipids", title: "Fatty Acids & Cholesterol", subtitle: "Saturated, unsaturated, trans fat & cholesterol" },
  { id: "other", title: "Hydration & Other", subtitle: "Water from food, caffeine & alcohol" },
];

export function NutritionView({
  logs,
  customFoods,
  healthDays,
  workspace,
  selectedDate,
  today,
  unit,
  lengthUnit,
  onSaveLog,
  onSaveLogs,
  onDeleteLog,
  onSaveCustomFood,
  onDeleteCustomFood,
  onUpdateNutritionGoals,
  onLogWater,
  onAsk,
}: NutritionViewProps) {
  const [tab, setTab] = useState<SubTab>("diary");
  const [searchOpen, setSearchOpen] = useState<{ meal: MealSlot; editing?: NutritionLog } | null>(null);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [customModal, setCustomModal] = useState<{ editing?: CustomFood } | null>(null);
  const [trendRange, setTrendRange] = useState<7 | 14 | 30 | 90>(30);
  const [nutrientFilter, setNutrientFilter] = useState<"all" | NutrientGroup>("all");
  const [expandedNutrient, setExpandedNutrient] = useState<string | null>(null);
  const [foodQuery, setFoodQuery] = useState("");

  const profile = workspace.health;
  const summary = useMemo(() => dailyNutritionSummary(logs, selectedDate, profile), [logs, selectedDate, profile]);
  const yesterday = useMemo(() => addDays(selectedDate, -1), [selectedDate]);
  const yesterdaySummary = useMemo(() => dailyNutritionSummary(logs, yesterday, profile), [logs, yesterday, profile]);
  const trends = useMemo(() => nutritionTrends(logs, trendRange, selectedDate, profile), [logs, trendRange, selectedDate, profile]);

  const healthDay = useMemo(() => healthDays.find((d) => d.date === selectedDate), [healthDays, selectedDate]);
  const waterMl = Math.round(healthDay?.metrics.waterMl || 0);
  const activeKcal = healthDay?.metrics.activeKcal;

  const copyMealFromYesterday = (meal: MealSlot) => {
    const sourceLogs = yesterdaySummary.byMeal[meal].logs;
    if (!sourceLogs.length) return;
    const now = new Date().toISOString();
    const cloned = sourceLogs.map((l) => ({
      ...l,
      id: crypto.randomUUID(),
      date: selectedDate,
      createdAt: now,
      updatedAt: now,
    }));
    onSaveLogs(cloned);
  };

  // Ring math for calories
  const calPct = Math.min(100, Math.max(0, summary.calorieBalance.pct));
  const ringR = 49;
  const ringC = 2 * Math.PI * ringR;
  const overCalories = summary.calorieBalance.remaining < 0;

  const filteredCustomFoods = useMemo(() => {
    const q = foodQuery.trim().toLowerCase();
    const sorted = [...customFoods].sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name));
    if (!q) return sorted;
    return sorted.filter((f) => f.name.toLowerCase().includes(q) || (f.brand || "").toLowerCase().includes(q));
  }, [customFoods, foodQuery]);

  return (
    <div className="nu-root">
      <div className="nu-subnav">
        <div className="nu-subnav-left">
          <div className="hl-views" role="tablist" aria-label="Nutrition sections">
            {([
              ["diary", "Diary"],
              ["nutrients", "Nutrients"],
              ["trends", "Trends"],
              ["foods", `My Foods${customFoods.length ? ` (${customFoods.length})` : ""}`],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="nu-subnav-actions">
          <button
            type="button"
            className="ws-button ws-secondary"
            onClick={() => onAsk(`Review my nutrition for ${selectedDate} (calories, macros, sodium, sugar, and key vitamins/minerals) and give practical suggestions.`)}
            title="Ask AI nutrition coach"
          >
            <Sparkles size={14} /> Analyze day
          </button>
          <button type="button" className="ws-button ws-secondary" onClick={() => setGoalsOpen(true)}>
            <Target size={14} /> Daily goals
          </button>
          <button type="button" className="ws-button ws-primary" onClick={() => setSearchOpen({ meal: guessDefaultMeal() })}>
            <Plus size={15} /> Log food
          </button>
        </div>
      </div>

      {tab === "diary" && (
        <>
          {/* 3-Card Daily Macro & Energy Summary */}
          <div className="nu-hero">
            {/* Energy Budget */}
            <section className="hl-card">
              <header>
                <span>Energy budget</span>
                <small>{summary.calorieBalance.pct}% of goal</small>
              </header>
              <div className="nu-energy-row">
                <div className="nu-ring-wrap">
                  <svg width="118" height="118" viewBox="0 0 118 118" aria-hidden="true">
                    <circle cx="59" cy="59" r={ringR} className="hl-ring-track" style={{ strokeWidth: 9 }} />
                    <circle
                      cx="59"
                      cy="59"
                      r={ringR}
                      className="hl-ring-value"
                      style={{
                        strokeWidth: 9,
                        stroke: overCalories ? "var(--hl-warn)" : "var(--nu-pro)",
                      }}
                      strokeDasharray={`${(ringC * calPct) / 100} ${ringC}`}
                      transform="rotate(-90 59 59)"
                    />
                  </svg>
                  <div className="nu-ring-center">
                    <strong>{Math.abs(summary.calorieBalance.remaining).toLocaleString()}</strong>
                    <small>{overCalories ? "kcal over" : "kcal left"}</small>
                  </div>
                </div>
                <div className="nu-energy-stats">
                  <div className="nu-energy-kv">
                    <span>Consumed</span>
                    <b>{summary.calorieBalance.consumed.toLocaleString()} kcal</b>
                  </div>
                  <div className="nu-energy-kv">
                    <span>Daily goal</span>
                    <b>{summary.targets.calories.toLocaleString()} kcal</b>
                  </div>
                  {activeKcal !== undefined && (
                    <div className="nu-energy-kv">
                      <span>Active burn</span>
                      <b>{Math.round(activeKcal).toLocaleString()} kcal</b>
                    </div>
                  )}
                  <div className="nu-split-bar" title="Calorie distribution by macronutrient">
                    <div className="nu-split-p" style={{ width: `${summary.macroEnergyPct.protein}%` }} />
                    <div className="nu-split-c" style={{ width: `${summary.macroEnergyPct.carbs}%` }} />
                    <div className="nu-split-f" style={{ width: `${summary.macroEnergyPct.fat}%` }} />
                  </div>
                  <div className="nu-split-legend">
                    <span><i className="nu-dot" style={{ background: "var(--nu-pro)" }} /> P {summary.macroEnergyPct.protein}%</span>
                    <span><i className="nu-dot" style={{ background: "var(--nu-carb)" }} /> C {summary.macroEnergyPct.carbs}%</span>
                    <span><i className="nu-dot" style={{ background: "var(--nu-fat)" }} /> F {summary.macroEnergyPct.fat}%</span>
                  </div>
                </div>
              </div>
            </section>

            {/* Macronutrients + Water */}
            <section className="hl-card">
              <header>
                <span>Macronutrients</span>
                <small>Net carbs {summary.netCarbsG} g</small>
              </header>
              <div className="nu-macro-list">
                <MacroBar
                  label="Protein"
                  value={summary.totals.proteinG || 0}
                  target={summary.targets.proteinG}
                  color="var(--nu-pro)"
                />
                <MacroBar
                  label="Carbs"
                  sub={`${Math.round((summary.totals.fiberG || 0) * 10) / 10}g fiber · ${Math.round((summary.totals.sugarG || 0) * 10) / 10}g sugar`}
                  value={summary.totals.carbsG || 0}
                  target={summary.targets.carbsG}
                  color="var(--nu-carb)"
                />
                <MacroBar
                  label="Fat"
                  sub={summary.totals.saturatedFatG ? `${Math.round(summary.totals.saturatedFatG * 10) / 10}g sat fat` : undefined}
                  value={summary.totals.fatG || 0}
                  target={summary.targets.fatG}
                  color="var(--nu-fat)"
                />
              </div>

              <div className="nu-water-strip">
                <div className="nu-water-info">
                  <Droplets size={14} />
                  <span>Water</span>
                  <b>{waterMl.toLocaleString()}</b>
                  <span className="hl-muted">/ {summary.targets.waterMl.toLocaleString()} ml</span>
                </div>
                <div className="nu-water-btns">
                  {waterMl >= 250 && (
                    <button type="button" className="nu-chip-btn" onClick={() => onLogWater(selectedDate, Math.max(0, waterMl - 250))}>
                      −250
                    </button>
                  )}
                  <button type="button" className="nu-chip-btn" onClick={() => onLogWater(selectedDate, waterMl + 250)}>
                    +250 ml
                  </button>
                  <button type="button" className="nu-chip-btn" onClick={() => onLogWater(selectedDate, waterMl + 500)}>
                    +500 ml
                  </button>
                </div>
              </div>
            </section>

            {/* Key Health & Micronutrient Highlights */}
            <section className="hl-card">
              <header>
                <span>Sodium, sugar &amp; micros</span>
                <button type="button" className="hl-link" style={{ marginTop: 0 }} onClick={() => setTab("nutrients")}>
                  All 37 nutrients →
                </button>
              </header>
              <div className="nu-micro-mini">
                {([
                  { key: "sodiumMg", label: "Sodium", target: summary.targets.sodiumMaxMg, isLimit: true },
                  { key: "fiberG", label: "Fiber", target: summary.targets.fiberG, isLimit: false },
                  { key: "sugarG", label: "Sugar", target: summary.targets.sugarMaxG, isLimit: true },
                  { key: "potassiumMg", label: "Potassium", target: summary.targets.potassiumMg, isLimit: false },
                  { key: "calciumMg", label: "Calcium", target: summary.targets.nutrients.calciumMg || 1000, isLimit: false },
                  { key: "ironMg", label: "Iron", target: summary.targets.nutrients.ironMg || 8, isLimit: false },
                  { key: "vitaminCMg", label: "Vitamin C", target: summary.targets.nutrients.vitaminCMg || 90, isLimit: false },
                  { key: "vitaminDMcg", label: "Vitamin D", target: summary.targets.nutrients.vitaminDMcg || 15, isLimit: false },
                ] as const).map((item) => {
                  const val = summary.totals[item.key] || 0;
                  const pct = item.target > 0 ? Math.min(100, Math.round((val / item.target) * 100)) : 0;
                  const over = item.isLimit && val > item.target;
                  const met = !item.isLimit && val >= item.target;
                  const def = summary.progress.find((p) => p.def.key === item.key)?.def;
                  return (
                    <div key={item.key} className="nu-micro-cell">
                      <div className="nu-micro-cell-top">
                        <span>{item.label}</span>
                        <b>
                          {formatNutrientValue(item.key, val)}
                          <span className="hl-muted" style={{ fontWeight: 400 }}> / {item.target}{def?.unit}</span>
                        </b>
                      </div>
                      <div className="nu-micro-track">
                        <span
                          style={{
                            width: `${pct}%`,
                            background: over ? "var(--hl-bad)" : met ? "var(--hl-good)" : "var(--workspace-accent, #4f85c5)",
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Meal Diary Sections */}
          <div className="nu-meals">
            {MEAL_SLOTS.map((m) => {
              const bucket = summary.byMeal[m.id];
              const yestCount = yesterdaySummary.byMeal[m.id].logs.length;
              const Icon = MEAL_ICON[m.id];
              return (
                <section key={m.id} className="nu-meal-card">
                  <header className={`nu-meal-head${bucket.logs.length === 0 ? " nu-meal-head-empty" : ""}`}>
                    <div className="nu-meal-title">
                      <Icon size={15} />
                      <span>{m.label}</span>
                      {bucket.logs.length > 0 && <span className="nu-meal-count">{bucket.logs.length}</span>}
                    </div>
                    <div className="nu-meal-meta">
                      {bucket.logs.length > 0 && (
                        <div className="nu-meal-totals">
                          <span><b>{Math.round(bucket.totals.calories || 0)}</b> kcal</span>
                          <span>P <b>{Math.round(bucket.totals.proteinG || 0)}</b>g</span>
                          <span>C <b>{Math.round(bucket.totals.carbsG || 0)}</b>g</span>
                          <span>F <b>{Math.round(bucket.totals.fatG || 0)}</b>g</span>
                        </div>
                      )}
                      {bucket.logs.length === 0 && yestCount > 0 && (
                        <button
                          type="button"
                          className="nu-meal-add"
                          onClick={() => copyMealFromYesterday(m.id)}
                          title={`Copy ${yestCount} item${yestCount === 1 ? "" : "s"} from yesterday's ${m.label.toLowerCase()}`}
                        >
                          <Copy size={12} /> Copy yesterday
                        </button>
                      )}
                      <button type="button" className="nu-meal-add" onClick={() => setSearchOpen({ meal: m.id })}>
                        <Plus size={13} /> Add food
                      </button>
                    </div>
                  </header>

                  {bucket.logs.length > 0 && (
                    <ul className="nu-log-list">
                      {bucket.logs.map((log) => (
                        <li
                          key={log.id}
                          className="nu-log-row"
                          onClick={() => setSearchOpen({ meal: log.meal, editing: log })}
                          tabIndex={0}
                          onKeyDown={(e) => { if (e.key === "Enter") setSearchOpen({ meal: log.meal, editing: log }); }}
                        >
                          <div className="nu-log-main">
                            <div className="nu-log-name">
                              <span>{log.name}</span>
                              {log.brand && <span className="nu-source-tag">{log.brand}</span>}
                            </div>
                            <div className="nu-log-sub">
                              {log.amount} × {log.unit} ({log.grams} g)
                              {log.nutrients.sodiumMg ? ` · ${Math.round(log.nutrients.sodiumMg)}mg Na` : ""}
                              {log.nutrients.sugarG ? ` · ${Math.round(log.nutrients.sugarG * 10) / 10}g sugar` : ""}
                              {log.note ? ` · ${log.note}` : ""}
                            </div>
                          </div>
                          <div className="nu-log-macros">
                            <span className="nu-log-m">P {Math.round(log.nutrients.proteinG || 0)}g</span>
                            <span className="nu-log-m">C {Math.round(log.nutrients.carbsG || 0)}g</span>
                            <span className="nu-log-m">F {Math.round(log.nutrients.fatG || 0)}g</span>
                            <span className="nu-log-kcal">{Math.round(log.nutrients.calories || 0)} kcal</span>
                          </div>
                          <button
                            type="button"
                            className="ws-icon-button nu-log-del"
                            aria-label={`Delete ${log.name}`}
                            title="Delete entry"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteLog(log.id);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}

      {tab === "nutrients" && (
        <>
          <div className="nu-nutrients-bar">
            <div className="hl-unit-group" role="group" aria-label="Filter nutrient groups">
              {([
                ["all", "All nutrients"],
                ["macros", "Macros"],
                ["minerals", "Minerals"],
                ["vitamins", "Vitamins"],
                ["lipids", "Fats"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`hl-seg-btn${nutrientFilter === id ? " is-active" : ""}`}
                  onClick={() => setNutrientFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="hl-muted hl-small">
              Click any nutrient to see which foods contributed today.
            </span>
          </div>

          <div className="nu-nutrients-grid">
            {GROUP_LABELS.filter((g) => nutrientFilter === "all" || nutrientFilter === g.id).map((group) => {
              const items = summary.progress.filter((p) => p.def.group === group.id);
              return (
                <section key={group.id} className="hl-card">
                  <header>
                    <span>{group.title}</span>
                    <small>{group.subtitle}</small>
                  </header>
                  <div className="nu-nutrient-list">
                    {items.map((item) => (
                      <NutrientRow
                        key={item.def.key}
                        item={item}
                        expanded={expandedNutrient === item.def.key}
                        onToggle={() => setExpandedNutrient((cur) => (cur === item.def.key ? null : item.def.key))}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}

      {tab === "trends" && (
        <div className="hl-trends">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div className="ws-stats" style={{ flex: 1 }}>
              {[
                { label: "Logging streak", value: `${trends.streak}d`, detail: `${trends.loggedDays} of ${trendRange} days logged`, icon: Flame, color: "rose" },
                { label: "Avg calories", value: trends.avgCalories !== undefined ? `${Math.round(trends.avgCalories).toLocaleString()}` : "—", detail: `Goal ${summary.targets.calories.toLocaleString()} kcal`, icon: Flame, color: "amber" },
                { label: "Avg protein", value: trends.avgProteinG !== undefined ? `${trends.avgProteinG} g` : "—", detail: `Goal ${summary.targets.proteinG} g (${trends.proteinHitDays}d ≥90%)`, icon: Target, color: "green" },
                { label: "Avg sodium", value: trends.avgSodiumMg !== undefined ? `${Math.round(trends.avgSodiumMg).toLocaleString()} mg` : "—", detail: `Limit ${summary.targets.sodiumMaxMg.toLocaleString()} mg`, icon: Sparkles, color: "blue" },
              ].map((s) => (
                <div className="ws-stat" key={s.label}>
                  <div><span>{s.label}</span><s.icon size={16} className={`ws-text-${s.color}`} /></div>
                  <strong>{s.value}</strong>
                  <small>{s.detail}</small>
                </div>
              ))}
            </div>
            <div className="hl-range" role="group" aria-label="Trend range">
              {([7, 14, 30, 90] as const).map((r) => (
                <button key={r} type="button" aria-pressed={trendRange === r} onClick={() => setTrendRange(r)}>
                  {r}d
                </button>
              ))}
            </div>
          </div>

          <div className="hl-grid2">
            <section className="hl-card">
              <header><span>Daily calories</span><small>goal {summary.targets.calories.toLocaleString()} kcal</small></header>
              <TimeChart
                kind="bar"
                points={trends.series.map((p) => ({ date: p.date, value: p.calories }))}
                label="Calories"
                format={(v) => `${Math.round(v).toLocaleString()} kcal`}
                goal={{ value: summary.targets.calories, label: "goal" }}
              />
            </section>
            <section className="hl-card">
              <header><span>Protein intake</span><small>goal {summary.targets.proteinG} g</small></header>
              <TimeChart
                kind="bar"
                points={trends.series.map((p) => ({ date: p.date, value: p.proteinG }))}
                label="Protein"
                format={(v) => `${Math.round(v)} g`}
                goal={{ value: summary.targets.proteinG, label: "goal" }}
              />
            </section>
            <section className="hl-card">
              <header><span>Carbohydrates vs Fat</span><small>grams per day</small></header>
              <TimeChart
                points={trends.series.map((p) => ({ date: p.date, value: p.carbsG }))}
                compare={{ points: trends.series.map((p) => ({ date: p.date, value: p.fatG })), label: "Fat" }}
                label="Carbs"
                format={(v) => `${Math.round(v)} g`}
              />
            </section>
            <section className="hl-card">
              <header><span>Sodium</span><small>limit {summary.targets.sodiumMaxMg.toLocaleString()} mg</small></header>
              <TimeChart
                points={trends.series.map((p) => ({ date: p.date, value: p.sodiumMg }))}
                label="Sodium"
                format={(v) => `${Math.round(v).toLocaleString()} mg`}
                goal={{ value: summary.targets.sodiumMaxMg, label: "limit" }}
              />
            </section>
          </div>
        </div>
      )}

      {tab === "foods" && (
        <div className="nu-meals">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div className="nu-search-box" style={{ maxWidth: 380 }}>
              <Search size={15} />
              <input
                value={foodQuery}
                onChange={(e) => setFoodQuery(e.target.value)}
                placeholder="Filter your custom foods…"
              />
            </div>
            <button type="button" className="ws-button ws-primary" onClick={() => setCustomModal({})}>
              <Plus size={15} /> Create custom food
            </button>
          </div>

          {filteredCustomFoods.length === 0 ? (
            <div className="hl-empty">
              <span className="ws-icon ws-color-rose"><Utensils size={22} /></span>
              <strong>No custom foods yet</strong>
              <p>Create reusable foods, protein shakes, or homemade recipes with your own nutrition facts so they're one tap away.</p>
              <div className="hl-empty-actions">
                <button type="button" className="ws-button ws-primary" onClick={() => setCustomModal({})}>
                  <Plus size={15} /> Create custom food
                </button>
              </div>
            </div>
          ) : (
            <div className="nu-foods-grid">
              {filteredCustomFoods.map((food) => {
                const f = food.servingGrams / 100;
                const kcal = Math.round((food.nutrientsPer100g.calories || 0) * f);
                const p = Math.round((food.nutrientsPer100g.proteinG || 0) * f * 10) / 10;
                const c = Math.round((food.nutrientsPer100g.carbsG || 0) * f * 10) / 10;
                const fat = Math.round((food.nutrientsPer100g.fatG || 0) * f * 10) / 10;
                return (
                  <article key={food.id} className="nu-food-card">
                    <div className="nu-food-card-head">
                      <div>
                        <strong>{food.name}</strong>
                        <p className="hl-muted hl-small">{food.brand ? `${food.brand} · ` : ""}{food.servingLabel} ({food.servingGrams} g)</p>
                      </div>
                      <button
                        type="button"
                        className="ws-icon-button"
                        aria-label={food.favorite ? "Unfavorite" : "Favorite"}
                        onClick={() => onSaveCustomFood({ ...food, favorite: !food.favorite || undefined, updatedAt: new Date().toISOString() })}
                      >
                        <Star size={15} fill={food.favorite ? "currentColor" : "none"} className={food.favorite ? "ws-text-amber" : ""} />
                      </button>
                    </div>
                    <div style={{ fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                      <b>{kcal} kcal</b> · P {p}g · C {c}g · F {fat}g
                    </div>
                    <div className="nu-food-card-foot">
                      <button
                        type="button"
                        className="nu-meal-add"
                        onClick={() => {
                          const now = new Date().toISOString();
                          onSaveLog({
                            id: crypto.randomUUID(),
                            date: selectedDate,
                            meal: guessDefaultMeal(),
                            foodId: food.id,
                            name: food.name,
                            brand: food.brand,
                            source: "custom",
                            amount: 1,
                            unit: food.servingLabel,
                            grams: food.servingGrams,
                            nutrients: Object.fromEntries(Object.entries(food.nutrientsPer100g).map(([k, v]) => [k, Math.round((v as number) * f * 100) / 100])),
                            per100g: food.nutrientsPer100g,
                            portions: [{ label: food.servingLabel, grams: food.servingGrams }],
                            createdAt: now,
                            updatedAt: now,
                          });
                          setTab("diary");
                        }}
                      >
                        <Plus size={12} /> Log {selectedDate === today ? "today" : selectedDate}
                      </button>
                      <div style={{ display: "flex", gap: 4 }}>
                        <button type="button" className="ws-icon-button" aria-label={`Edit ${food.name}`} onClick={() => setCustomModal({ editing: food })}>
                          <Edit3 size={14} />
                        </button>
                        <button type="button" className="ws-icon-button" aria-label={`Delete ${food.name}`} onClick={() => onDeleteCustomFood(food.id)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {searchOpen && (
        <FoodSearchModal
          date={selectedDate}
          initialMeal={searchOpen.meal}
          recentLogs={logs}
          customFoods={customFoods}
          editingLog={searchOpen.editing}
          onClose={() => setSearchOpen(null)}
          onSaveLog={onSaveLog}
          onDeleteLog={onDeleteLog}
          onCreateCustomFood={() => setCustomModal({})}
        />
      )}

      {goalsOpen && (
        <NutritionGoalsModal
          profile={profile}
          days={healthDays}
          unit={unit}
          lengthUnit={lengthUnit}
          onClose={() => setGoalsOpen(false)}
          onSave={onUpdateNutritionGoals}
        />
      )}

      {customModal && (
        <CustomFoodModal
          initial={customModal.editing}
          onClose={() => setCustomModal(null)}
          onSave={onSaveCustomFood}
        />
      )}
    </div>
  );
}

function MacroBar({ label, sub, value, target, color }: { label: string; sub?: string; value: number; target: number; color: string }) {
  const pct = target > 0 ? Math.min(100, Math.round((value / target) * 100)) : 0;
  const rounded = Math.round(value * 10) / 10;
  const diff = Math.round((target - value) * 10) / 10;
  return (
    <div className="nu-macro-item">
      <div className="nu-macro-top">
        <span className="nu-macro-name">
          {label}
          {sub && <small>{sub}</small>}
        </span>
        <span className="nu-macro-nums">
          <b>{rounded}g</b> / {target}g · {diff >= 0 ? `${diff}g left` : `${Math.abs(diff)}g over`}
        </span>
      </div>
      <div className="nu-bar-track">
        <div className="nu-bar-fill" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

function NutrientRow({ item, expanded, onToggle }: { item: NutrientProgress; expanded: boolean; onToggle: () => void }) {
  const { def, value, target, pct, status, contributors } = item;
  const fillPct = pct !== undefined ? Math.min(100, Math.max(0, pct)) : 0;
  const barColor =
    status === "over" ? "var(--hl-bad)"
    : status === "met" ? "var(--hl-good)"
    : "var(--workspace-accent, #4f85c5)";

  return (
    <div className="nu-nutrient-row">
      <div className="nu-nutrient-head" onClick={onToggle} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onToggle(); } }}>
        <span className="nu-nutrient-label">
          {contributors.length > 0 ? (expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />) : <span style={{ width: 13 }} />}
          {def.label}
        </span>
        <span className="nu-nutrient-vals">
          <b>{formatNutrientValue(def.key, value)} {def.unit}</b>
          {target !== undefined && <small>/ {target.toLocaleString()} {def.unit}{def.isLimit ? " max" : ""}</small>}
          {pct !== undefined && (
            <span className={`nu-pct-pill nu-pct-${status === "none" ? "progress" : status}`}>
              {pct}%
            </span>
          )}
        </span>
      </div>
      {target !== undefined && (
        <div className="nu-micro-track">
          <span style={{ width: `${fillPct}%`, background: barColor }} />
        </div>
      )}
      {expanded && (
        <div className="nu-contrib">
          {contributors.length === 0 ? (
            <span className="hl-muted">No logged foods contributed {def.label.toLowerCase()} today.</span>
          ) : (
            contributors.slice(0, 6).map((c) => (
              <div key={c.id} className="nu-contrib-item">
                <span>{c.name} <small className="hl-muted">({c.meal})</small></span>
                <b>{formatNutrientValue(def.key, c.amount)} {def.unit}</b>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function guessDefaultMeal(): MealSlot {
  const h = new Date().getHours();
  if (h < 11) return "breakfast";
  if (h < 15) return "lunch";
  if (h < 20) return "dinner";
  return "snack";
}
