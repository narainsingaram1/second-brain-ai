import { useMemo, useState } from "react";
import { Calculator, X } from "lucide-react";
import type { HealthDay, HealthProfile, NutritionGoals } from "../../../types";
import {
  calculateTdeeGoals,
  DEFAULT_NUTRITION_GOALS,
  effectiveNutritionTargets,
  normalizeNutritionGoals,
  type TdeeActivity,
  type TdeeGoal,
} from "../../../utils/nutrition";
import { fromUnit, toUnit, type WeightUnit } from "../../../utils/trainingBase";
import { fromLengthUnit, toLengthUnit, type LengthUnit } from "../../../utils/bodyProgress";
import { DialogBackdrop } from "../../workspace/DialogBackdrop";

interface Props {
  profile?: HealthProfile;
  days: HealthDay[];
  unit: WeightUnit;
  lengthUnit: LengthUnit;
  onClose: () => void;
  onSave: (nutrition: NutritionGoals) => void;
}

export function NutritionGoalsModal({ profile, days, unit, lengthUnit, onClose, onSave }: Props) {
  const effective = effectiveNutritionTargets(profile);
  const [macroMode, setMacroMode] = useState<"grams" | "percent">(profile?.nutrition?.macroMode || "grams");
  const [calories, setCalories] = useState(String(effective.calories));
  const [proteinG, setProteinG] = useState(String(effective.proteinG));
  const [carbsG, setCarbsG] = useState(String(effective.carbsG));
  const [fatG, setFatG] = useState(String(effective.fatG));
  const [fiberG, setFiberG] = useState(String(effective.fiberG));
  const [sugarMaxG, setSugarMaxG] = useState(String(effective.sugarMaxG));
  const [saturatedFatMaxG, setSaturatedFatMaxG] = useState(String(effective.saturatedFatMaxG));
  const [sodiumMaxMg, setSodiumMaxMg] = useState(String(effective.sodiumMaxMg));
  const [potassiumMg, setPotassiumMg] = useState(String(effective.potassiumMg));
  const [cholesterolMaxMg, setCholesterolMaxMg] = useState(String(effective.cholesterolMaxMg));
  const [waterMl, setWaterMl] = useState(String(effective.waterMl));

  // TDEE calculator state
  const [showCalc, setShowCalc] = useState(false);
  const latestWeightKg = useMemo(() => {
    const withW = [...days].reverse().find((d) => d.metrics.weightKg !== undefined);
    return withW?.metrics.weightKg ?? profile?.startWeightKg ?? 75;
  }, [days, profile?.startWeightKg]);
  const [calcWeight, setCalcWeight] = useState(String(Math.round(toUnit(latestWeightKg, unit) * 10) / 10));
  const [calcHeight, setCalcHeight] = useState(
    String(Math.round(toLengthUnit(profile?.heightCm || 175, lengthUnit) * 10) / 10)
  );
  const [calcAge, setCalcAge] = useState(String(profile?.birthYear ? Math.max(15, new Date().getFullYear() - profile.birthYear) : 25));
  const [calcSex, setCalcSex] = useState<"male" | "female">(profile?.sex || "male");
  const [calcActivity, setCalcActivity] = useState<TdeeActivity>("moderate");
  const [calcGoal, setCalcGoal] = useState<TdeeGoal>("maintain");

  const calNum = Math.max(0, Number(calories) || 0);
  const pNum = Math.max(0, Number(proteinG) || 0);
  const cNum = Math.max(0, Number(carbsG) || 0);
  const fNum = Math.max(0, Number(fatG) || 0);
  const macroSumCal = pNum * 4 + cNum * 4 + fNum * 9;
  const pct = (kcal: number) => (macroSumCal > 0 ? Math.round((kcal / macroSumCal) * 100) : 0);

  const [pPct, setPPct] = useState(String(pct(pNum * 4) || 30));
  const [cPct, setCPct] = useState(String(pct(cNum * 4) || 40));
  const [fPct, setFPct] = useState(String(pct(fNum * 9) || 30));

  const switchMode = (next: "grams" | "percent") => {
    if (next === "percent") {
      setPPct(String(pct(pNum * 4) || 30));
      setCPct(String(pct(cNum * 4) || 40));
      setFPct(String(pct(fNum * 9) || 30));
    }
    setMacroMode(next);
  };

  const applyPct = (nextCal: number, np: number, nc: number, nf: number) => {
    setProteinG(String(Math.round(((nextCal * np) / 100) / 4)));
    setCarbsG(String(Math.round(((nextCal * nc) / 100) / 4)));
    setFatG(String(Math.round(((nextCal * nf) / 100) / 9)));
  };

  const tdeePreview = useMemo(() => {
    const wKg = fromUnit(Number(calcWeight) || 70, unit);
    const hCm = fromLengthUnit(Number(calcHeight) || 175, lengthUnit);
    const age = Math.min(100, Math.max(14, Number(calcAge) || 25));
    return calculateTdeeGoals({
      weightKg: wKg,
      heightCm: hCm,
      age,
      sex: calcSex,
      activity: calcActivity,
      goal: calcGoal,
    });
  }, [calcWeight, calcHeight, calcAge, calcSex, calcActivity, calcGoal, unit, lengthUnit]);

  const applyCalculated = () => {
    setCalories(String(tdeePreview.calories));
    setProteinG(String(tdeePreview.proteinG));
    setCarbsG(String(tdeePreview.carbsG));
    setFatG(String(tdeePreview.fatG));
    setFiberG(String(tdeePreview.fiberG));
    const sum = tdeePreview.proteinG * 4 + tdeePreview.carbsG * 4 + tdeePreview.fatG * 9;
    setPPct(String(Math.round((tdeePreview.proteinG * 400) / sum)));
    setCPct(String(Math.round((tdeePreview.carbsG * 400) / sum)));
    setFPct(String(Math.round((tdeePreview.fatG * 900) / sum)));
    setShowCalc(false);
  };

  const handleSave = () => {
    const num = (s: string, fallback: number) => {
      const n = Number(s);
      return Number.isFinite(n) && n >= 0 ? n : fallback;
    };
    const goals = normalizeNutritionGoals({
      calories: Math.round(num(calories, DEFAULT_NUTRITION_GOALS.calories)),
      proteinG: num(proteinG, DEFAULT_NUTRITION_GOALS.proteinG),
      carbsG: num(carbsG, DEFAULT_NUTRITION_GOALS.carbsG),
      fatG: num(fatG, DEFAULT_NUTRITION_GOALS.fatG),
      fiberG: num(fiberG, DEFAULT_NUTRITION_GOALS.fiberG),
      sugarMaxG: num(sugarMaxG, DEFAULT_NUTRITION_GOALS.sugarMaxG),
      saturatedFatMaxG: num(saturatedFatMaxG, DEFAULT_NUTRITION_GOALS.saturatedFatMaxG),
      sodiumMaxMg: Math.round(num(sodiumMaxMg, DEFAULT_NUTRITION_GOALS.sodiumMaxMg)),
      potassiumMg: Math.round(num(potassiumMg, DEFAULT_NUTRITION_GOALS.potassiumMg)),
      cholesterolMaxMg: Math.round(num(cholesterolMaxMg, DEFAULT_NUTRITION_GOALS.cholesterolMaxMg)),
      waterMl: Math.round(num(waterMl, DEFAULT_NUTRITION_GOALS.waterMl)),
      macroMode,
    });
    if (goals) onSave(goals);
    onClose();
  };

  const pctTotal = (Number(pPct) || 0) + (Number(cPct) || 0) + (Number(fPct) || 0);

  return (
    <DialogBackdrop label="Daily nutrition goals" onClose={onClose} className="ws-overlay">
      <form className="ws-dialog nu-goals-dialog" onSubmit={(e) => { e.preventDefault(); handleSave(); }}>
        <div className="ws-dialog-heading">
          <div>
            <h2>Daily nutrition targets</h2>
            <p>Set calorie, protein, carbohydrate, fat, and micronutrient goals for your day.</p>
          </div>
          <button type="button" className="ws-icon-button" aria-label="Close" onClick={onClose}><X size={19} /></button>
        </div>

        <div className="ws-form-body">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <div className="hl-unit-group" role="group" aria-label="Macro input mode">
              <button type="button" className={`hl-seg-btn${macroMode === "grams" ? " is-active" : ""}`} onClick={() => switchMode("grams")}>
                Edit by grams
              </button>
              <button type="button" className={`hl-seg-btn${macroMode === "percent" ? " is-active" : ""}`} onClick={() => switchMode("percent")}>
                Edit by % split
              </button>
            </div>
            <button type="button" className="ws-button ws-secondary" style={{ minHeight: 32, padding: "5px 11px", fontSize: 12.5 }} onClick={() => setShowCalc((v) => !v)}>
              <Calculator size={14} /> {showCalc ? "Hide TDEE calculator" : "TDEE & macro calculator"}
            </button>
          </div>

          {showCalc && (
            <div className="nu-calc-box">
              <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                <label>Weight ({unit})
                  <input inputMode="decimal" value={calcWeight} onChange={(e) => setCalcWeight(e.target.value)} />
                </label>
                <label>Height ({lengthUnit})
                  <input inputMode="decimal" value={calcHeight} onChange={(e) => setCalcHeight(e.target.value)} />
                </label>
                <label>Age
                  <input inputMode="numeric" value={calcAge} onChange={(e) => setCalcAge(e.target.value)} />
                </label>
                <label>Sex
                  <select value={calcSex} onChange={(e) => setCalcSex(e.target.value as "male" | "female")}>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                  </select>
                </label>
                <label>Activity level
                  <select value={calcActivity} onChange={(e) => setCalcActivity(e.target.value as TdeeActivity)}>
                    <option value="sedentary">Sedentary (desk)</option>
                    <option value="light">Light (1–3d/wk)</option>
                    <option value="moderate">Moderate (3–5d/wk)</option>
                    <option value="active">Active (6–7d/wk)</option>
                    <option value="very_active">Athlete / physical job</option>
                  </select>
                </label>
                <label>Goal
                  <select value={calcGoal} onChange={(e) => setCalcGoal(e.target.value as TdeeGoal)}>
                    <option value="lose_fast">Aggressive cut (−650)</option>
                    <option value="lose">Fat loss (−400)</option>
                    <option value="maintain">Maintain weight</option>
                    <option value="gain">Lean bulk (+300)</option>
                    <option value="gain_fast">Muscle gain (+500)</option>
                  </select>
                </label>
              </div>
              <div className="nu-calc-result">
                <span>
                  BMR <b>{tdeePreview.bmr}</b> · TDEE <b>{tdeePreview.tdee} kcal</b> → Target{" "}
                  <b>{tdeePreview.calories} kcal</b> ({tdeePreview.proteinG}g P · {tdeePreview.carbsG}g C · {tdeePreview.fatG}g F)
                </span>
                <button type="button" className="ws-button ws-primary" style={{ minHeight: 32, padding: "5px 12px", fontSize: 12.5 }} onClick={applyCalculated}>
                  Apply targets
                </button>
              </div>
            </div>
          )}

          <div className="hl-metric-grid">
            <label>
              Daily calorie goal (kcal)
              <input
                inputMode="numeric"
                value={calories}
                onChange={(e) => {
                  setCalories(e.target.value);
                  if (macroMode === "percent") {
                    const nextC = Number(e.target.value) || 0;
                    if (nextC > 0) applyPct(nextC, Number(pPct) || 0, Number(cPct) || 0, Number(fPct) || 0);
                  }
                }}
              />
            </label>
            <label>
              Daily water goal (ml)
              <input inputMode="numeric" value={waterMl} onChange={(e) => setWaterMl(e.target.value)} />
            </label>
          </div>

          {macroMode === "grams" ? (
            <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              <label>
                Protein (g) <small>{pct(pNum * 4)}%</small>
                <input inputMode="decimal" value={proteinG} onChange={(e) => setProteinG(e.target.value)} />
              </label>
              <label>
                Carbs (g) <small>{pct(cNum * 4)}%</small>
                <input inputMode="decimal" value={carbsG} onChange={(e) => setCarbsG(e.target.value)} />
              </label>
              <label>
                Fat (g) <small>{pct(fNum * 9)}%</small>
                <input inputMode="decimal" value={fatG} onChange={(e) => setFatG(e.target.value)} />
              </label>
            </div>
          ) : (
            <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              <label>
                Protein (%) <small>{proteinG} g</small>
                <input inputMode="numeric" value={pPct} onChange={(e) => { setPPct(e.target.value); applyPct(calNum, Number(e.target.value) || 0, Number(cPct) || 0, Number(fPct) || 0); }} />
              </label>
              <label>
                Carbs (%) <small>{carbsG} g</small>
                <input inputMode="numeric" value={cPct} onChange={(e) => { setCPct(e.target.value); applyPct(calNum, Number(pPct) || 0, Number(e.target.value) || 0, Number(fPct) || 0); }} />
              </label>
              <label>
                Fat (%) <small>{fatG} g</small>
                <input inputMode="numeric" value={fPct} onChange={(e) => { setFPct(e.target.value); applyPct(calNum, Number(pPct) || 0, Number(cPct) || 0, Number(e.target.value) || 0); }} />
              </label>
            </div>
          )}

          <div>
            <div className="nu-split-bar" aria-hidden="true">
              <div className="nu-split-p" style={{ width: `${pct(pNum * 4)}%` }} />
              <div className="nu-split-c" style={{ width: `${pct(cNum * 4)}%` }} />
              <div className="nu-split-f" style={{ width: `${pct(fNum * 9)}%` }} />
            </div>
            <p className="hl-muted hl-small" style={{ marginTop: 4 }}>
              Macro total: {Math.round(macroSumCal).toLocaleString()} kcal
              {macroMode === "percent" && pctTotal !== 100 ? ` · percentages sum to ${pctTotal}% (aim for 100%)` : ""}
              {macroMode === "grams" && calNum > 0 && Math.abs(macroSumCal - calNum) > 80 ? ` · calorie goal is ${calNum.toLocaleString()} kcal` : ""}
            </p>
          </div>

          <fieldset>
            <legend>Fiber, sugar &amp; mineral limits</legend>
            <div className="hl-metric-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
              <label>Fiber goal (g)<input inputMode="decimal" value={fiberG} onChange={(e) => setFiberG(e.target.value)} /></label>
              <label>Sugar limit (g)<input inputMode="decimal" value={sugarMaxG} onChange={(e) => setSugarMaxG(e.target.value)} /></label>
              <label>Sat fat limit (g)<input inputMode="decimal" value={saturatedFatMaxG} onChange={(e) => setSaturatedFatMaxG(e.target.value)} /></label>
              <label>Sodium limit (mg)<input inputMode="numeric" value={sodiumMaxMg} onChange={(e) => setSodiumMaxMg(e.target.value)} /></label>
              <label>Potassium goal (mg)<input inputMode="numeric" value={potassiumMg} onChange={(e) => setPotassiumMg(e.target.value)} /></label>
              <label>Cholesterol limit (mg)<input inputMode="numeric" value={cholesterolMaxMg} onChange={(e) => setCholesterolMaxMg(e.target.value)} /></label>
            </div>
          </fieldset>
        </div>

        <div className="ws-dialog-actions">
          <button type="button" className="ws-button ws-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="ws-button ws-primary">Save targets</button>
        </div>
      </form>
    </DialogBackdrop>
  );
}
