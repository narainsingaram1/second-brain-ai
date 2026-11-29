import { useState } from "react";
import { X } from "lucide-react";
import type { CustomFood, NutrientMap } from "../../../types";
import { cleanNutrientMap, normalizeCustomFood, NUTRIENTS, type NutrientKey } from "../../../utils/nutrition";
import { DialogBackdrop } from "../../workspace/DialogBackdrop";

interface Props {
  initial?: CustomFood;
  onClose: () => void;
  onSave: (food: CustomFood) => void;
}

const CORE_KEYS: NutrientKey[] = [
  "calories", "proteinG", "carbsG", "fatG", "fiberG", "sugarG", "addedSugarG", "saturatedFatG", "cholesterolMg", "sodiumMg", "potassiumMg", "calciumMg", "ironMg",
];
const EXTRA_KEYS: NutrientKey[] = [
  "vitaminAMcg", "vitaminCMg", "vitaminDMcg", "vitaminEMg", "vitaminKMcg", "vitaminB1Mg", "vitaminB2Mg", "vitaminB3Mg", "vitaminB6Mg", "vitaminB9Mcg", "vitaminB12Mcg", "magnesiumMg", "zincMg", "caffeineMg",
];

export function CustomFoodModal({ initial, onClose, onSave }: Props) {
  const [name, setName] = useState(initial?.name || "");
  const [brand, setBrand] = useState(initial?.brand || "");
  const [category, setCategory] = useState(initial?.category || "Custom Food");
  const [servingLabel, setServingLabel] = useState(initial?.servingLabel || "1 serving");
  const [servingGrams, setServingGrams] = useState(String(initial?.servingGrams ?? 100));
  const [per100, setPer100] = useState(false);
  const [showMicros, setShowMicros] = useState(false);
  const [error, setError] = useState("");

  const initVals = () => {
    const out: Record<string, string> = {};
    const factor = initial ? initial.servingGrams / 100 : 1;
    for (const def of NUTRIENTS) {
      const v = initial?.nutrientsPer100g[def.key];
      if (v !== undefined) out[def.key] = String(Math.round(v * factor * 100) / 100);
      else out[def.key] = "";
    }
    return out;
  };
  const [vals, setVals] = useState<Record<string, string>>(initVals);

  const handleSave = () => {
    if (!name.trim()) { setError("Give this food a name."); return; }
    const sg = Number(servingGrams);
    if (!(sg > 0 && sg <= 10000)) { setError("Serving weight must be between 1 and 10,000 g."); return; }
    const factor = per100 ? 1 : 100 / sg;
    const raw: NutrientMap = {};
    for (const def of NUTRIENTS) {
      const txt = (vals[def.key] || "").trim();
      if (!txt) continue;
      const n = Number(txt);
      if (Number.isFinite(n) && n >= 0) raw[def.key] = n * factor;
    }
    const now = new Date().toISOString();
    const record = normalizeCustomFood({
      id: initial?.id || crypto.randomUUID(),
      name: name.trim(),
      brand: brand.trim() || undefined,
      category: category.trim() || undefined,
      servingLabel: servingLabel.trim() || "1 serving",
      servingGrams: sg,
      nutrientsPer100g: cleanNutrientMap(raw),
      portions: [{ label: servingLabel.trim() || "1 serving", grams: sg }],
      favorite: initial?.favorite,
      createdAt: initial?.createdAt || now,
      updatedAt: now,
    });
    if (!record) { setError("Please check the entered numbers."); return; }
    onSave(record);
    onClose();
  };

  const renderField = (key: NutrientKey) => {
    const def = NUTRIENTS.find((n) => n.key === key)!;
    return (
      <label key={key}>
        {def.label} ({def.unit})
        <input
          inputMode="decimal"
          placeholder="0"
          value={vals[key] || ""}
          onChange={(e) => setVals((prev) => ({ ...prev, [key]: e.target.value }))}
        />
      </label>
    );
  };

  return (
    <DialogBackdrop label={initial ? "Edit custom food" : "Create custom food"} onClose={onClose} className="ws-overlay">
      <form className="ws-dialog nu-goals-dialog" onSubmit={(e) => { e.preventDefault(); handleSave(); }}>
        <div className="ws-dialog-heading">
          <div>
            <h2>{initial ? "Edit custom food" : "Create custom food"}</h2>
            <p>Save your own food, protein shake, or homemade recipe for fast logging anytime.</p>
          </div>
          <button type="button" className="ws-icon-button" aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>

        <div className="ws-form-body">
          {error && <p className="hl-error">{error}</p>}
          <div className="hl-metric-grid">
            <label>Food name *<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Homemade Protein Oats" /></label>
            <label>Brand / source <small>optional</small><input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="e.g. Homemade" /></label>
            <label>Serving label<input value={servingLabel} onChange={(e) => setServingLabel(e.target.value)} placeholder="1 bowl, 1 scoop..." /></label>
            <label>Serving weight (g)<input inputMode="decimal" value={servingGrams} onChange={(e) => setServingGrams(e.target.value)} /></label>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="hl-unit-group" role="group" aria-label="Nutrition label basis">
              <button type="button" className={`hl-seg-btn${!per100 ? " is-active" : ""}`} onClick={() => setPer100(false)}>
                Values per serving ({servingLabel || "serving"})
              </button>
              <button type="button" className={`hl-seg-btn${per100 ? " is-active" : ""}`} onClick={() => setPer100(true)}>
                Values per 100 g
              </button>
            </div>
            <label style={{ fontSize: 12, color: "var(--workspace-muted)" }}>
              <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Category" style={{ width: 140 }} />
            </label>
          </div>

          <fieldset>
            <legend>Calories, macros &amp; label facts</legend>
            <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              {CORE_KEYS.map(renderField)}
            </div>
          </fieldset>

          <div>
            <button type="button" className="hl-link" style={{ marginTop: 0 }} onClick={() => setShowMicros((v) => !v)}>
              {showMicros ? "Hide vitamins & extra minerals" : "+ Add vitamins & extra minerals (A, C, D, B12, Magnesium, Zinc…)"}
            </button>
            {showMicros && (
              <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: 10 }}>
                {EXTRA_KEYS.map(renderField)}
              </div>
            )}
          </div>
        </div>

        <div className="ws-dialog-actions">
          <button type="button" className="ws-button ws-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ws-button ws-primary">{initial ? "Save changes" : "Save food"}</button>
        </div>
      </form>
    </DialogBackdrop>
  );
}
