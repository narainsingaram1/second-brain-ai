import { useEffect, useMemo, useRef, useState } from "react";
import { Barcode, Check, Loader2, Plus, Search, Sparkles, Trash2, X } from "lucide-react";
import type { CustomFood, FoodItem, MealSlot, NutrientMap, NutritionLog } from "../../../types";
import {
  cleanNutrientMap,
  customFoodToFoodItem,
  ensureStandardPortions,
  formatNutrientValue,
  MEAL_SLOTS,
  normalizeNutritionLog,
  NUTRIENTS,
  scaleNutrients,
} from "../../../utils/nutrition";
import { loadFullUsdaDatabase, searchAllFoods, type FoodSearchScope } from "../../../utils/foodDatabase";
import { DialogBackdrop } from "../../workspace/DialogBackdrop";

interface Props {
  date: string;
  initialMeal: MealSlot;
  recentLogs: NutritionLog[];
  customFoods: CustomFood[];
  editingLog?: NutritionLog;
  onClose: () => void;
  onSaveLog: (log: NutritionLog) => void;
  onDeleteLog?: (id: string) => void;
  onCreateCustomFood: () => void;
}

const SOURCE_BADGE: Record<string, string> = {
  usda: "USDA",
  openfoodfacts: "Branded",
  builtin: "Core",
  custom: "Custom",
};

const QUICK_MULTS = [0.5, 1, 1.5, 2, 3];

export function FoodSearchModal({
  date,
  initialMeal,
  recentLogs,
  customFoods,
  editingLog,
  onClose,
  onSaveLog,
  onDeleteLog,
  onCreateCustomFood,
}: Props) {
  const [mode, setMode] = useState<"search" | "quick">(editingLog && !editingLog.per100g ? "quick" : "search");
  const [meal, setMeal] = useState<MealSlot>(editingLog?.meal || initialMeal);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<FoodSearchScope>("all");
  const [localResults, setLocalResults] = useState<FoodItem[]>([]);
  const [remoteResults, setRemoteResults] = useState<FoodItem[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const [showAllNutrients, setShowAllNutrients] = useState(false);

  // Selected food & portion state
  const initialFood = useMemo<FoodItem | null>(() => {
    if (!editingLog) return null;
    const per100g = editingLog.per100g || cleanNutrientMap(
      Object.fromEntries(Object.entries(editingLog.nutrients).map(([k, v]) => [k, (v as number) * (100 / Math.max(1, editingLog.grams))]))
    );
    const basePortions = editingLog.portions?.length
      ? editingLog.portions
      : [{ label: editingLog.unit, grams: editingLog.grams / Math.max(0.01, editingLog.amount) }];
    return {
      id: editingLog.foodId,
      name: editingLog.name,
      brand: editingLog.brand,
      source: editingLog.source,
      nutrientsPer100g: per100g,
      portions: ensureStandardPortions(basePortions),
    };
  }, [editingLog]);

  const [selected, setSelected] = useState<FoodItem | null>(initialFood);
  const [amountText, setAmountText] = useState(editingLog ? String(editingLog.amount) : "1");
  const [portionIdx, setPortionIdx] = useState(0);
  const [note, setNote] = useState(editingLog?.note || "");

  // Quick-add fields
  const [quickName, setQuickName] = useState(editingLog?.name || "");
  const [quickCal, setQuickCal] = useState(editingLog?.nutrients.calories !== undefined ? String(editingLog.nutrients.calories) : "");
  const [quickPro, setQuickPro] = useState(editingLog?.nutrients.proteinG !== undefined ? String(editingLog.nutrients.proteinG) : "");
  const [quickCarb, setQuickCarb] = useState(editingLog?.nutrients.carbsG !== undefined ? String(editingLog.nutrients.carbsG) : "");
  const [quickFat, setQuickFat] = useState(editingLog?.nutrients.fatG !== undefined ? String(editingLog.nutrients.fatG) : "");
  const [quickFiber, setQuickFiber] = useState(editingLog?.nutrients.fiberG !== undefined ? String(editingLog.nutrients.fiberG) : "");
  const [quickSugar, setQuickSugar] = useState(editingLog?.nutrients.sugarG !== undefined ? String(editingLog.nutrients.sugarG) : "");
  const [quickSodium, setQuickSodium] = useState(editingLog?.nutrients.sodiumMg !== undefined ? String(editingLog.nutrients.sodiumMg) : "");

  const inputRef = useRef<HTMLInputElement>(null);

  // Deduplicated recent foods from diary history for 1-tap logging before typing
  const recentFoods = useMemo<FoodItem[]>(() => {
    const map = new Map<string, FoodItem>();
    for (const l of [...recentLogs].reverse()) {
      const key = l.foodId || l.name.toLowerCase();
      if (map.has(key) || !l.per100g) continue;
      map.set(key, {
        id: l.foodId,
        name: l.name,
        brand: l.brand,
        source: l.source,
        nutrientsPer100g: l.per100g,
        portions: ensureStandardPortions(l.portions || [{ label: l.unit, grams: l.grams / Math.max(0.01, l.amount) }]),
      });
      if (map.size >= 14) break;
    }
    return [...map.values()];
  }, [recentLogs]);

  // Preload full 7,484 USDA database in background when modal opens
  useEffect(() => {
    void loadFullUsdaDatabase();
  }, []);

  // Sync portionIdx when selecting a new food
  const selectFood = (food: FoodItem) => {
    setSelected(food);
    setPortionIdx(0);
    const first = food.portions[0];
    setAmountText(first && first.label === "g" ? "100" : "1");
  };

  useEffect(() => {
    if (!editingLog) return;
    if (!initialFood) return;
    const idx = initialFood.portions.findIndex((p) => p.label === editingLog.unit);
    setPortionIdx(idx >= 0 ? idx : 0);
  }, [editingLog, initialFood]);

  // Search local immediately + debounce remote Open Food Facts
  useEffect(() => {
    if (mode !== "search" || editingLog) return;
    const controller = new AbortController();
    let active = true;

    const q = query.trim();
    if (!q) {
      const customs = customFoods.map(customFoodToFoodItem);
      setLocalResults(scope === "custom" ? customs : [...customs, ...recentFoods]);
      setRemoteResults([]);
      setSearchingRemote(false);
      // Still search local core foods if empty recents
      if (scope === "usda" || (scope === "all" && !customs.length && !recentFoods.length)) {
        searchAllFoods("", { customFoods, scope, signal: controller.signal, limit: 25 }).then(({ local }) => {
          if (active) setLocalResults(local);
        }).catch(() => {});
      }
      return () => { active = false; controller.abort(); };
    }

    // Immediate local search
    searchAllFoods(q, { customFoods, scope: scope === "branded" ? "custom" : scope, signal: controller.signal, limit: 35 })
      .then(({ local }) => {
        if (active && scope !== "branded") setLocalResults(local);
      })
      .catch(() => {});

    // Debounced live remote search (Open Food Facts 3M+ foods + barcode)
    if (scope === "all" || scope === "branded") {
      setSearchingRemote(true);
      const timer = setTimeout(() => {
        searchAllFoods(q, { customFoods, scope: "branded", signal: controller.signal, limit: 24 })
          .then(({ remote }) => {
            if (active) setRemoteResults(remote);
          })
          .catch(() => {})
          .finally(() => {
            if (active) setSearchingRemote(false);
          });
      }, 280);
      return () => {
        active = false;
        clearTimeout(timer);
        controller.abort();
      };
    } else {
      setRemoteResults([]);
      setSearchingRemote(false);
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [query, scope, mode, customFoods, recentFoods, editingLog]);

  const activePortion = selected?.portions[portionIdx] || selected?.portions[0] || { label: "100 g", grams: 100 };
  const amountNum = Math.max(0.01, Number(amountText) || 0);
  const totalGrams = Math.round(amountNum * activePortion.grams * 100) / 100;
  const previewNutrients = useMemo<NutrientMap>(
    () => (selected ? scaleNutrients(selected.nutrientsPer100g, totalGrams) : {}),
    [selected, totalGrams]
  );

  const handleLogSelected = () => {
    if (!selected) return;
    if (!(amountNum > 0) || !(totalGrams > 0)) return;
    const now = new Date().toISOString();
    const log = normalizeNutritionLog({
      id: editingLog?.id || crypto.randomUUID(),
      date: editingLog?.date || date,
      meal,
      foodId: selected.id,
      name: selected.name,
      brand: selected.brand,
      source: selected.source,
      amount: amountNum,
      unit: activePortion.label,
      grams: totalGrams,
      nutrients: previewNutrients,
      per100g: selected.nutrientsPer100g,
      portions: selected.portions,
      note: note.trim() || undefined,
      createdAt: editingLog?.createdAt || now,
      updatedAt: now,
    });
    if (log) {
      onSaveLog(log);
      onClose();
    }
  };

  const handleQuickSave = () => {
    if (!quickName.trim()) return;
    const n = (s: string) => {
      const v = Number(s);
      return Number.isFinite(v) && v >= 0 ? v : undefined;
    };
    const calories = n(quickCal) ?? Math.round((n(quickPro) || 0) * 4 + (n(quickCarb) || 0) * 4 + (n(quickFat) || 0) * 9);
    const nutrients = cleanNutrientMap({
      calories,
      proteinG: n(quickPro),
      carbsG: n(quickCarb),
      fatG: n(quickFat),
      fiberG: n(quickFiber),
      sugarG: n(quickSugar),
      sodiumMg: n(quickSodium),
    });
    const now = new Date().toISOString();
    const log = normalizeNutritionLog({
      id: editingLog?.id || crypto.randomUUID(),
      date: editingLog?.date || date,
      meal,
      foodId: editingLog?.foodId || `quick-${crypto.randomUUID().slice(0, 8)}`,
      name: quickName.trim(),
      source: "custom",
      amount: 1,
      unit: "1 serving",
      grams: 100,
      nutrients,
      note: note.trim() || undefined,
      createdAt: editingLog?.createdAt || now,
      updatedAt: now,
    });
    if (log) {
      onSaveLog(log);
      onClose();
    }
  };

  const isBarcodeQuery = /^\d{8,14}$/.test(query.trim().replace(/\s+/g, ""));
  const hasAnyResults = localResults.length > 0 || remoteResults.length > 0;

  return (
    <DialogBackdrop label={editingLog ? `Edit ${editingLog.name}` : "Log food"} onClose={onClose} className="ws-overlay">
      <div className="ws-dialog nu-search-dialog">
        <div className="ws-dialog-heading">
          <div>
            <h2>{editingLog ? editingLog.name : "Log food"}</h2>
            <p>
              {editingLog
                ? "Adjust serving amount, portion unit, meal, or inspect full nutrients."
                : "Search 7,400+ USDA whole foods, 3M+ Open Food Facts branded products, barcodes, or your custom foods."}
            </p>
          </div>
          <button type="button" className="ws-icon-button" aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>

        {/* Meal selector & Quick Add toggle */}
        <div className="nu-search-top">
          <div className="hl-views" role="group" aria-label="Meal">
            {MEAL_SLOTS.map((m) => (
              <button key={m.id} type="button" aria-selected={meal === m.id} onClick={() => setMeal(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          {!editingLog && (
            <div className="hl-unit-group" style={{ marginLeft: "auto" }}>
              <button type="button" className={`hl-seg-btn${mode === "search" ? " is-active" : ""}`} onClick={() => setMode("search")}>
                Database search
              </button>
              <button type="button" className={`hl-seg-btn${mode === "quick" ? " is-active" : ""}`} onClick={() => setMode("quick")}>
                Quick add macros
              </button>
            </div>
          )}
        </div>

        {mode === "quick" ? (
          <form className="ws-form-body" onSubmit={(e) => { e.preventDefault(); handleQuickSave(); }}>
            <div className="hl-metric-grid">
              <label style={{ gridColumn: "1 / -1" }}>Food or meal name *
                <input autoFocus value={quickName} onChange={(e) => setQuickName(e.target.value)} placeholder="e.g. Chipotle Chicken Bowl" />
              </label>
              <label>Calories (kcal)<input inputMode="decimal" placeholder="0" value={quickCal} onChange={(e) => setQuickCal(e.target.value)} /></label>
              <label>Protein (g)<input inputMode="decimal" placeholder="0" value={quickPro} onChange={(e) => setQuickPro(e.target.value)} /></label>
              <label>Carbs (g)<input inputMode="decimal" placeholder="0" value={quickCarb} onChange={(e) => setQuickCarb(e.target.value)} /></label>
              <label>Fat (g)<input inputMode="decimal" placeholder="0" value={quickFat} onChange={(e) => setQuickFat(e.target.value)} /></label>
              <label>Fiber (g) <small>optional</small><input inputMode="decimal" placeholder="0" value={quickFiber} onChange={(e) => setQuickFiber(e.target.value)} /></label>
              <label>Sugar (g) <small>optional</small><input inputMode="decimal" placeholder="0" value={quickSugar} onChange={(e) => setQuickSugar(e.target.value)} /></label>
              <label>Sodium (mg) <small>optional</small><input inputMode="numeric" placeholder="0" value={quickSodium} onChange={(e) => setQuickSodium(e.target.value)} /></label>
              <label>Note <small>optional</small><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Restaurant, prep..." /></label>
            </div>
            <div className="ws-dialog-actions" style={{ marginTop: 12 }}>
              {editingLog && onDeleteLog && (
                <button type="button" className="ws-button ws-secondary hl-danger" onClick={() => { onDeleteLog(editingLog.id); onClose(); }}>
                  <Trash2 size={14} /> Delete
                </button>
              )}
              <button type="button" className="ws-button ws-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="ws-button ws-primary" disabled={!quickName.trim()}>
                <Check size={15} /> {editingLog ? "Save changes" : `Add to ${MEAL_SLOTS.find((m) => m.id === meal)?.label}`}
              </button>
            </div>
          </form>
        ) : (
          <>
            {!editingLog && (
              <div className="nu-search-top">
                <div className="nu-search-box">
                  {isBarcodeQuery ? <Barcode size={16} /> : <Search size={16} />}
                  <input
                    ref={inputRef}
                    autoFocus
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search chicken breast, Greek yogurt, Fairlife, or paste a barcode…"
                    aria-label="Search foods"
                  />
                  {query && (
                    <button type="button" className="ws-icon-button" aria-label="Clear search" onClick={() => setQuery("")}>
                      <X size={14} />
                    </button>
                  )}
                </div>
                <div className="hl-unit-group" role="group" aria-label="Food source filter">
                  {([
                    ["all", "All"],
                    ["usda", "Whole Foods (USDA)"],
                    ["branded", "Branded (OFF)"],
                    ["custom", "My Foods"],
                  ] as const).map(([id, label]) => (
                    <button key={id} type="button" className={`hl-seg-btn${scope === id ? " is-active" : ""}`} onClick={() => setScope(id)}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="nu-search-split" style={editingLog ? { gridTemplateColumns: "1fr" } : undefined}>
              {!editingLog && (
                <div className="nu-results-pane" role="listbox" aria-label="Food search results">
                  {!query.trim() && (
                    <div className="nu-result-group">
                      <span>{scope === "custom" ? "My custom foods" : "Recent & custom foods"}</span>
                      <button type="button" className="hl-link" style={{ marginTop: 0 }} onClick={() => { onClose(); onCreateCustomFood(); }}>
                        + New custom food
                      </button>
                    </div>
                  )}

                  {localResults.length > 0 && (
                    <>
                      {query.trim() && (
                        <div className="nu-result-group">
                          <span>Whole Foods &amp; Custom ({localResults.length})</span>
                          <span>per 100 g</span>
                        </div>
                      )}
                      {localResults.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          role="option"
                          aria-selected={selected?.id === f.id}
                          className="nu-result-btn"
                          onClick={() => selectFood(f)}
                        >
                          <div className="nu-result-info">
                            <strong>{f.name}</strong>
                            <small>
                              <span className="nu-source-tag">{SOURCE_BADGE[f.source] || f.source}</span>
                              {f.brand || f.category || "Whole food"} · P {Math.round(f.nutrientsPer100g.proteinG || 0)}g · C {Math.round(f.nutrientsPer100g.carbsG || 0)}g · F {Math.round(f.nutrientsPer100g.fatG || 0)}g
                            </small>
                          </div>
                          <div className="nu-result-cal">
                            <b>{Math.round(f.nutrientsPer100g.calories || 0)}</b>
                            <small>kcal/100g</small>
                          </div>
                        </button>
                      ))}
                    </>
                  )}

                  {(searchingRemote || remoteResults.length > 0) && (
                    <>
                      <div className="nu-result-group">
                        <span>Packaged &amp; Branded · Open Food Facts {remoteResults.length ? `(${remoteResults.length})` : ""}</span>
                        {searchingRemote && <Loader2 size={13} className="ws-spin" />}
                      </div>
                      {remoteResults.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          role="option"
                          aria-selected={selected?.id === f.id}
                          className="nu-result-btn"
                          onClick={() => selectFood(f)}
                        >
                          <div className="nu-result-info">
                            <strong>{f.name}</strong>
                            <small>
                              <span className="nu-source-tag">Branded</span>
                              {f.brand ? `${f.brand} · ` : ""}P {Math.round(f.nutrientsPer100g.proteinG || 0)}g · C {Math.round(f.nutrientsPer100g.carbsG || 0)}g · F {Math.round(f.nutrientsPer100g.fatG || 0)}g
                            </small>
                          </div>
                          <div className="nu-result-cal">
                            <b>{Math.round(f.nutrientsPer100g.calories || 0)}</b>
                            <small>kcal/100g</small>
                          </div>
                        </button>
                      ))}
                    </>
                  )}

                  {!hasAnyResults && !searchingRemote && (
                    <div style={{ padding: 28, textAlign: "center" }}>
                      <p className="hl-muted" style={{ fontSize: 13 }}>
                        {query.trim()
                          ? "No matching foods found. Try simpler words, a barcode, or Quick add."
                          : "Start typing to search 7,400+ USDA whole foods & 3M+ packaged products."}
                      </p>
                      <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 12 }}>
                        <button type="button" className="ws-button ws-secondary" onClick={() => { setQuickName(query.trim()); setMode("quick"); }}>
                          <Sparkles size={14} /> Quick add "{query.trim() || "food"}"
                        </button>
                        <button type="button" className="ws-button ws-secondary" onClick={() => { onClose(); onCreateCustomFood(); }}>
                          <Plus size={14} /> Create custom food
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Right Pane: Portion & Live Nutrition Facts */}
              <div className="nu-detail-pane">
                {selected ? (
                  <>
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span className="nu-source-tag">{SOURCE_BADGE[selected.source] || selected.source}</span>
                        {selected.brand && <span className="hl-muted hl-small">{selected.brand}</span>}
                      </div>
                      <h3 style={{ fontSize: 15, fontWeight: 600, marginTop: 4 }}>{selected.name}</h3>
                    </div>

                    <div className="nu-portion-row">
                      <input
                        type="number"
                        step="any"
                        min="0.01"
                        aria-label="Amount"
                        value={amountText}
                        onChange={(e) => setAmountText(e.target.value)}
                      />
                      <select
                        aria-label="Serving unit"
                        value={portionIdx}
                        onChange={(e) => setPortionIdx(Number(e.target.value))}
                      >
                        {selected.portions.map((p, i) => (
                          <option key={`${p.label}-${i}`} value={i}>
                            {p.label} ({p.grams} g)
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="nu-quick-mult">
                      <span className="hl-muted hl-small" style={{ marginRight: 4 }}>Quick qty:</span>
                      {QUICK_MULTS.map((m) => (
                        <button key={m} type="button" className="nu-chip-btn" onClick={() => setAmountText(String(m))}>
                          {m}×
                        </button>
                      ))}
                      <span className="hl-muted hl-small" style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>
                        = {totalGrams} g
                      </span>
                    </div>

                    <div className="nu-facts-card">
                      <div className="nu-facts-hero">
                        <span style={{ fontSize: 13, fontWeight: 500 }}>Nutrition Facts</span>
                        <strong>{Math.round(previewNutrients.calories || 0)} kcal</strong>
                      </div>
                      <div className="nu-facts-macros">
                        <div className="nu-facts-macro">
                          <small style={{ color: "var(--nu-pro)" }}>Protein</small>
                          <b>{formatNutrientValue("proteinG", previewNutrients.proteinG || 0)} g</b>
                        </div>
                        <div className="nu-facts-macro">
                          <small style={{ color: "var(--nu-carb)" }}>Carbs</small>
                          <b>{formatNutrientValue("carbsG", previewNutrients.carbsG || 0)} g</b>
                        </div>
                        <div className="nu-facts-macro">
                          <small style={{ color: "var(--nu-fat)" }}>Fat</small>
                          <b>{formatNutrientValue("fatG", previewNutrients.fatG || 0)} g</b>
                        </div>
                      </div>
                      <div className="nu-facts-list">
                        <div><span>Fiber</span><b>{formatNutrientValue("fiberG", previewNutrients.fiberG || 0)} g</b></div>
                        <div><span>Sugar</span><b>{formatNutrientValue("sugarG", previewNutrients.sugarG || 0)} g</b></div>
                        <div><span>Sat. Fat</span><b>{formatNutrientValue("saturatedFatG", previewNutrients.saturatedFatG || 0)} g</b></div>
                        <div><span>Sodium</span><b>{formatNutrientValue("sodiumMg", previewNutrients.sodiumMg || 0)} mg</b></div>
                        <div><span>Potassium</span><b>{formatNutrientValue("potassiumMg", previewNutrients.potassiumMg || 0)} mg</b></div>
                        <div><span>Calcium</span><b>{formatNutrientValue("calciumMg", previewNutrients.calciumMg || 0)} mg</b></div>
                        <div><span>Iron</span><b>{formatNutrientValue("ironMg", previewNutrients.ironMg || 0)} mg</b></div>
                        <div><span>Vitamin C</span><b>{formatNutrientValue("vitaminCMg", previewNutrients.vitaminCMg || 0)} mg</b></div>
                      </div>

                      <button
                        type="button"
                        className="hl-link"
                        style={{ alignSelf: "flex-start" }}
                        onClick={() => setShowAllNutrients((v) => !v)}
                      >
                        {showAllNutrients ? "Hide full vitamins & minerals" : "Show all vitamins & minerals →"}
                      </button>

                      {showAllNutrients && (
                        <div className="nu-facts-list" style={{ paddingTop: 6, borderTop: "1px solid var(--workspace-line)" }}>
                          {NUTRIENTS.filter((d) => !["calories", "proteinG", "carbsG", "fatG", "fiberG", "sugarG", "saturatedFatG", "sodiumMg", "potassiumMg", "calciumMg", "ironMg", "vitaminCMg"].includes(d.key))
                            .filter((d) => (previewNutrients[d.key] || 0) > 0)
                            .map((d) => (
                              <div key={d.key}>
                                <span>{d.shortLabel}</span>
                                <b>{formatNutrientValue(d.key, previewNutrients[d.key])} {d.unit}</b>
                              </div>
                            ))}
                        </div>
                      )}
                    </div>

                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Optional note (e.g. post-workout, with olive oil)"
                      style={{
                        height: 34, border: "1px solid var(--workspace-line)", borderRadius: 8,
                        padding: "0 10px", background: "var(--workspace-panel)", color: "var(--workspace-ink)", font: "inherit", fontSize: 13,
                      }}
                    />

                    <div className="ws-dialog-actions" style={{ marginTop: "auto", paddingTop: 4 }}>
                      {editingLog && onDeleteLog && (
                        <button type="button" className="ws-button ws-secondary hl-danger" onClick={() => { onDeleteLog(editingLog.id); onClose(); }}>
                          <Trash2 size={14} /> Delete
                        </button>
                      )}
                      <button type="button" className="ws-button ws-primary" style={{ flex: 1 }} onClick={handleLogSelected}>
                        <Check size={15} /> {editingLog ? "Save changes" : `Add to ${MEAL_SLOTS.find((m) => m.id === meal)?.label}`}
                      </button>
                    </div>
                  </>
                ) : (
                  <div style={{ margin: "auto", textAlign: "center", padding: 16 }}>
                    <p className="hl-muted" style={{ fontSize: 13 }}>
                      Select a food on the left to adjust serving amount and preview calories, sodium, sugars, vitamins, and minerals.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </DialogBackdrop>
  );
}
