import { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, Trash2, Flame, Beef, Droplets, Utensils, Coffee, Sun, Moon,
  Camera, Search, X, Check, AlertTriangle, Pencil,
} from "lucide-react";
import { apiData, MEAL_TYPES, type Meal, type Profile, type DailyMetric } from "../lib/api/dataAdapter";
import { completeMeal, createCustomFood, deleteCustomFood, lookupBarcode, updateCustomFood } from "../lib/api/nutritionApi";
import { ApiError } from "../lib/api/apiClient";
import { BarcodeScanner } from "./BarcodeScanner";
import type { Food, MealItem } from "../lib/types";
import { macroTotals } from "../lib/insights";
import { calculateNutrition, sumNutrition } from "../lib/nutrition";
import { Modal, EmptyState, SectionHeader, ProgressRing, UndoBanner } from "../components/ui";
import { useUndoDelete } from "../lib/useUndoDelete";
import { todayISO, dateOffset, formatDate, round } from "../lib/utils";
import FoodScannerModal from "./FoodScannerModal";

type Props = {
  meals: Meal[];
  mealItems: MealItem[];
  foods: Food[];
  profile: Profile | null;
  todayMetric: DailyMetric | null;
  /** Monotonic counter: each increase opens the AI scanner once (PWA shortcut launch). */
  autoOpenScannerSignal?: number;
  onRefresh: () => void;
};

const mealIcon = {
  Breakfast: <Coffee size={18} />,
  Lunch: <Sun size={18} />,
  Dinner: <Moon size={18} />,
  Snack: <Utensils size={18} />,
};

type ComposeRow = { key: string; food: Food; grams: number };

let rowCounter = 0;
const nextRowKey = () => `r${++rowCounter}`;

export default function NutritionView({ meals, mealItems, foods, profile, todayMetric, autoOpenScannerSignal, onRefresh }: Props) {
  const [manualOpen, setManualOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const lastAutoOpenRef = useRef(0);
  useEffect(() => {
    if (autoOpenScannerSignal && autoOpenScannerSignal > lastAutoOpenRef.current) {
      lastAutoOpenRef.current = autoOpenScannerSignal;
      setScannerOpen(true);
    }
  }, [autoOpenScannerSignal]);
  const [foodPickerOpen, setFoodPickerOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<number | null>(null);
  const [foodSearch, setFoodSearch] = useState("");
  const [barcodeCode, setBarcodeCode] = useState("");
  const [barcodeError, setBarcodeError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [canScan] = useState(() => typeof window !== "undefined" && "BarcodeDetector" in window);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customEditingId, setCustomEditingId] = useState<string | null>(null);
  const [customSaving, setCustomSaving] = useState(false);
  const [customError, setCustomError] = useState<string | null>(null);
  const [customForm, setCustomForm] = useState({
    name: "", barcode: "", calories: "", protein_g: "", carbs_g: "", fat_g: "",
    fiber_g: "", sugar_g: "", sodium_mg: "",
  });

  const { undo: undoOffer, offer: offerUndo, dismiss: dismissUndo, runUndo } = useUndoDelete();
  const [drafts, setDrafts] = useState<ComposeRow[]>([]);
  const [mealForm, setMealForm] = useState({ meal_type: "Breakfast" as string, name: "" });

  const today = todayISO();
  const todayMeals = useMemo(() => meals.filter((m) => m.meal_date === today), [meals, today]);
  const totals = useMemo(() => macroTotals(todayMeals), [todayMeals]);
  const weekMeals = useMemo(() => meals.filter((m) => m.meal_date >= offsetDays(6)), [meals]);
  const weekTotals = useMemo(() => macroTotals(weekMeals), [weekMeals]);

  const calorieTarget = profile?.calorie_target ?? 2400;
  const proteinTarget = profile?.protein_target_g ?? 150;
  const waterTarget = profile?.water_target_oz ?? 100;
  const fiberTotal = useMemo(
    () => round(todayMeals.reduce((s, m) => s + Number(m.fiber_g ?? 0), 0), 1),
    [todayMeals]
  );

  const draftTotals = useMemo(() => {
    if (drafts.length === 0) return null;
    return sumNutrition(drafts.map((d) => calculateNutrition(d.food, d.grams)));
  }, [drafts]);

  const filteredFoods = useMemo(() => {
    const needle = foodSearch.trim().toLowerCase();
    if (!needle) return foods.slice(0, 40);
    return foods.filter((f) => f.name.toLowerCase().includes(needle) || f.category.toLowerCase().includes(needle)).slice(0, 40);
  }, [foods, foodSearch]);

  function itemsForMeal(mealId: string) {
    return mealItems.filter((i) => i.meal_id === mealId);
  }

  function openManual() {
    setDrafts([]);
    setMealForm({ meal_type: "Breakfast", name: "" });
    setError(null);
    setManualOpen(true);
  }

  function addDraft(food: Food) {
    if (pickerTarget !== null) {
      setDrafts((prev) => prev.map((d, i) => (i === pickerTarget ? { ...d, food } : d)));
    } else {
      setDrafts((prev) => [...prev, { key: nextRowKey(), food, grams: 100 }]);
    }
    setPickerTarget(null);
    setFoodPickerOpen(false);
    setFoodSearch("");
  }

  function openCustomForCreate() {
    setCustomEditingId(null);
    setCustomError(null);
    setCustomOpen(true);
  }

  function openCustomForEdit(food: Food) {
    const num = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
    setCustomEditingId(food.id);
    setCustomForm({
      name: food.name,
      barcode: food.barcode ?? "",
      calories: num(food.calories),
      protein_g: num(food.protein_g),
      carbs_g: num(food.carbs_g),
      fat_g: num(food.fat_g),
      fiber_g: num(food.fiber_g),
      sugar_g: num(food.sugar_g),
      sodium_mg: num(food.sodium_mg),
    });
    setCustomError(null);
    setCustomOpen(true);
  }

  async function saveCustomFood() {
    const name = customForm.name.trim();
    if (!name) { setCustomError("Give the food a name."); return; }
    const calories = Number(customForm.calories);
    if (!Number.isFinite(calories) || calories < 0) {
      setCustomError("Enter calories per 100 g (0 or more).");
      return;
    }
    const optional = (label: string, v: string): number | null | "invalid" => {
      if (v.trim() === "") return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : "invalid";
    };
    const protein_g = optional("Protein", customForm.protein_g);
    const carbs_g = optional("Carbs", customForm.carbs_g);
    const fat_g = optional("Fat", customForm.fat_g);
    const fiber_g = optional("Fiber", customForm.fiber_g);
    const sugar_g = optional("Sugar", customForm.sugar_g);
    const sodium_mg = optional("Sodium", customForm.sodium_mg);
    if ([protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg].includes("invalid")) {
      setCustomError("Macro values must be numbers (0 or more, per 100 g).");
      return;
    }
    setCustomSaving(true);
    setCustomError(null);
    try {
      const payload = {
        name,
        barcode: customForm.barcode.trim() || null,
        calories,
        protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg,
      };
      const saved = customEditingId
        ? await updateCustomFood<Food>(customEditingId, payload)
        : await createCustomFood<Food>(payload);
      const editingId = customEditingId;
      setCustomOpen(false);
      setCustomEditingId(null);
      setCustomForm({ name: "", barcode: "", calories: "", protein_g: "", carbs_g: "", fat_g: "", fiber_g: "", sugar_g: "", sodium_mg: "" });
      if (editingId) {
        // Editing refreshes any in-meal draft of the same food to the saved values.
        setDrafts((prev) => prev.map((d) => (d.food.id === saved.id ? { ...d, food: saved } : d)));
      } else {
        addDraft(saved);
      }
      onRefresh();
    } catch (e) {
      setCustomError(e instanceof ApiError && e.message
        ? e.message
        : "That food could not be created. Please try again.");
    } finally {
      setCustomSaving(false);
    }
  }

  async function deleteCustom(food: Food) {
    setBarcodeError(null);
    try {
      await deleteCustomFood(food.id);
      onRefresh();
    } catch (e) {
      setBarcodeError(e instanceof ApiError && e.message
        ? e.message
        : "That food could not be deleted. Please try again.");
    }
  }

  async function lookupBarcodeCode(code: string) {
    const trimmed = code.trim();
    if (!trimmed) return;
    setBarcodeError(null);
    try {
      const food = await lookupBarcode<Food>(trimmed);
      if (food && food.id) {
        addDraft(food);
        setBarcodeCode("");
      } else {
        setBarcodeError("No food found for that barcode.");
      }
    } catch {
      setBarcodeError("No food found for that barcode. Check the digits and try again.");
    }
  }

  function setGrams(key: string, grams: number) {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, grams: Math.max(1, Math.min(5000, Number.isFinite(grams) ? grams : d.grams)) } : d))
    );
  }

  async function saveManualMeal() {
    if (drafts.length === 0) {
      setError("Add at least one food item.");
      return;
    }
    const name = mealForm.name.trim() || drafts.map((d) => d.food.name).slice(0, 3).join(", ");
    const values = sumNutrition(drafts.map((d) => calculateNutrition(d.food, d.grams)));

    setSaving(true);
    setError(null);

    try {
      await completeMeal({ meal: { meal_date: today, meal_type: mealForm.meal_type.toUpperCase(), name, source: 'manual' }, items: drafts.map((d) => ({ food_id: d.food.id, grams: d.grams, quantity: 1 })) });
    } catch { setSaving(false); setError('That meal could not be saved. Please try again.'); return; }
    setSaving(false);
    setManualOpen(false);
    onRefresh();
  }

  async function deleteMeal(id: string) {
    // The adapter reports a failure through { error } rather than throwing, so the result has to
    // be inspected. Refreshing on a rejected delete made the meal look removed until the next
    // reload, and silently discarded the error.
    const meal = meals.find((m) => m.id === id);
    const snapshot = itemsForMeal(id);
    const { error } = await apiData.from("meals").delete().eq("id", id);
    if (error) {
      setError("That meal could not be deleted. Please try again.");
      return;
    }
    setError(null);
    onRefresh();
    if (meal && snapshot.length > 0 && snapshot.every((i) => i.food_id)) {
      offerUndo(`Deleted ${meal.name}`, async () => {
        try {
          await completeMeal({
            meal: { meal_date: meal.meal_date, meal_type: meal.meal_type, name: meal.name, source: "manual" },
            items: snapshot.map((i) => ({ food_id: i.food_id, grams: i.grams ?? 100, quantity: i.quantity ?? 1 })),
          });
          onRefresh();
        } catch {
          setError("That meal could not be restored.");
        }
      });
    }
  }

  /**
   * Re-logs a past meal for today through the canonical endpoint.
   *
   * <p>This used to copy the row with its stored macros and then copy each item, in two separate
   * requests. The server no longer accepts nutrition totals from a client, so the foods and portion
   * weights are resent and the totals are derived again, which also means a food whose catalog entry
   * has changed since is now costed at today's values.
   */
  async function repeatMeal(m: Meal) {
    const items = itemsForMeal(m.id).filter((i) => i.food_id);
    if (items.length === 0) {
      setError("That meal has no foods on record, so it cannot be repeated.");
      return;
    }
    setError(null);
    try {
      await completeMeal({
        meal: { meal_date: today, meal_type: m.meal_type, name: m.name, source: m.source },
        items: items.map((i) => ({ food_id: i.food_id, grams: Number(i.grams), quantity: Number(i.quantity ?? 1) })),
      });
      onRefresh();
    } catch {
      setError("That meal could not be repeated. Please try again.");
    }
  }

  const recentMeals = useMemo(() => {
    const seen = new Set<string>();
    return meals
      .filter((m) => {
        if (m.meal_date === today || seen.has(m.name)) return false;
        seen.add(m.name);
        return true;
      })
      .slice(0, 6);
  }, [meals, today]);

  return (
    <div className="flex-col" style={{ animation: "fadeInUp 0.4s ease both" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12 }}>
        <SectionHeader title="Nutrition" subtitle="Calories, macros and hydration for today" />
      {undoOffer && <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn" onClick={() => setScannerOpen(true)}>
            <Camera size={16} /> Scan food with AI
          </button>
          <button className="btn btn-secondary" onClick={openManual}>
            <Plus size={16} /> Manual entry
          </button>
        </div>
      </div>

      <div className="card">
        <div className="ring-wrap" style={{ justifyContent: "space-around", flexWrap: "wrap", gap: 28 }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={totals.calories} max={calorieTarget} size={130} stroke={12} color="var(--warning)" sublabel="CALORIES" />
            <span className="stat-meta">{Math.max(0, calorieTarget - totals.calories)} remaining</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={totals.protein} max={proteinTarget} size={130} stroke={12} color="var(--accent)" sublabel="PROTEIN" />
            <span className="stat-meta">{totals.protein}g of {proteinTarget}g</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={todayMetric?.water_oz ?? 0} max={waterTarget} size={130} stroke={12} color="var(--cyan)" sublabel="WATER" />
            <span className="stat-meta">{todayMetric?.water_oz ?? 0} of {waterTarget} oz</span>
          </div>
        </div>
      </div>

      <div className="grid-4">
        <MacroCard icon={<Flame size={18} />} label="Calories" value={totals.calories} unit="kcal" color="var(--warning)" target={calorieTarget} />
        <MacroCard icon={<Beef size={18} />} label="Protein" value={totals.protein} unit="g" color="var(--accent)" target={proteinTarget} />
        <MacroCard icon={<Utensils size={18} />} label="Carbs" value={totals.carbs} unit="g" color="var(--success)" target={Math.round(calorieTarget * 0.45 / 4)} />
        <MacroCard icon={<Droplets size={18} />} label="Fat" value={totals.fat} unit="g" color="var(--violet)" target={Math.round(calorieTarget * 0.28 / 9)} />
      </div>

      <div>
        <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>Today's meals</h3>
        {todayMeals.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Utensils size={28} color="var(--text-faint)" />}
              title="No meals logged today"
              message="Log a meal manually or scan a photo to see how your nutrition supports training."
              action={
                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  <button className="btn btn-sm" onClick={() => setScannerOpen(true)}>
                    <Camera size={14} /> Scan food
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={openManual}>
                    <Plus size={14} /> Manual entry
                  </button>
                </div>
              }
            />
          </div>
        ) : (
          <div className="flex-col" style={{ gap: 10 }}>
            {todayMeals.map((m) => {
              const items = itemsForMeal(m.id);
              const isOpen = expanded === m.id;
              return (
                <div className="card" key={m.id}>
                  <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                    <div className="workout-icon" style={{ background: "color-mix(in srgb, var(--warning) 14%, transparent)", color: "var(--warning)" }}>
                      {mealIcon[m.meal_type as keyof typeof mealIcon] ?? <Utensils size={18} />}
                    </div>
                    <div className="workout-info">
                      <div className="workout-title">{m.name}</div>
                      <div className="workout-meta">
                        <span>{m.meal_type}</span>
                        <span>{m.calories} kcal</span>
                        <span>{m.protein_g}g protein</span>
                        <span>{m.carbs_g}g carbs</span>
                        <span>{m.fat_g}g fat</span>
                        {m.source === "scanner" && (
                          <span className="badge" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>
                            <Camera size={11} /> AI scanned
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {items.length > 0 && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setExpanded(isOpen ? null : m.id)}>
                          {isOpen ? "Hide" : `${items.length} item${items.length === 1 ? "" : "s"}`}
                        </button>
                      )}
                      <button className="btn btn-secondary btn-sm" onClick={() => deleteMeal(m.id)} aria-label="Delete meal">
                        <Trash2 size={14} color="var(--danger)" />
                      </button>
                    </div>
                  </div>

                  {isOpen && items.length > 0 && (
                    <div style={{ marginTop: 14, display: "flex", flexDirection: "column", gap: 8 }}>
                      {items.map((i) => (
                        <div key={i.id} className="template-row">
                          <span style={{ color: "var(--text-secondary)", fontSize: 13 }}>
                            {i.food_name} <span className="stat-meta">· {Math.round(i.grams)}g</span>
                          </span>
                          <span className="stat-meta">
                            {Math.round(i.calories)} kcal · {round(i.protein_g, 1)}g protein
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {recentMeals.length > 0 && (
        <div>
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 4px" }}>Quick add</h3>
          <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 12px" }}>Log a meal you have eaten before in one tap.</p>
          <div className="grid-3">
            {recentMeals.map((m) => (
              <button key={m.id} className="card" onClick={() => repeatMeal(m)} style={{ textAlign: "left", cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{m.name}</span>
                  <Plus size={15} color="var(--accent)" />
                </div>
                <span className="stat-meta">{m.calories} kcal · {m.protein_g}g protein · {formatDate(m.meal_date)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 16px" }}>This week's nutrition</h3>
        <div className="grid-4">
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.calories / 7).toLocaleString()}</div><span className="stat-meta">avg calories per day</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.protein / 7)}g</div><span className="stat-meta">avg protein per day</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.carbs / 7)}g</div><span className="stat-meta">avg carbs per day</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{fiberTotal}g</div><span className="stat-meta">fiber today</span></div>
        </div>
      </div>

      {manualOpen && (
        <Modal title="Add a meal" onClose={() => setManualOpen(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">Meal</label>
                <select className="form-select" value={mealForm.meal_type} onChange={(e) => setMealForm({ ...mealForm, meal_type: e.target.value })}>
                  {MEAL_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">Meal name (optional)</label>
                <input className="form-input" placeholder="e.g. Chicken bowl" value={mealForm.name} onChange={(e) => setMealForm({ ...mealForm, name: e.target.value })} />
              </div>
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>Foods in this meal</div>
              {drafts.length === 0 && (
                <p style={{ fontSize: 13, color: "var(--text-faint)", margin: "0 0 10px" }}>
                  Search the nutrition database to add foods.
                </p>
              )}
              <div className="flex-col" style={{ gap: 8 }}>
                {drafts.map((d, idx) => {
                  const v = calculateNutrition(d.food, d.grams);
                  return (
                    <div key={d.key} className="scan-item">
                      <div className="scan-item-head">
                        <div>
                          <div className="scan-item-name">{d.food.name}</div>
                          <div className="scan-item-nutrition" style={{ marginTop: 4 }}>
                            <span>≈{Math.round(v.calories)} kcal</span>
                            <span>{round(v.protein_g, 1)}g protein</span>
                          </div>
                        </div>
                        <button className="icon-btn" onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))} aria-label="Remove item">
                          <X size={15} color="var(--danger)" />
                        </button>
                      </div>
                      <div className="scan-item-controls">
                        <div className="portion-control">
                          <button className="portion-btn" onClick={() => setGrams(d.key, d.grams - 10)} aria-label="Decrease">−</button>
                          <input className="form-input portion-input" type="number" min={1} value={Math.round(d.grams)} onChange={(e) => setGrams(d.key, Number(e.target.value))} aria-label="Grams" />
                          <span className="portion-unit">g</span>
                          <button className="portion-btn" onClick={() => setGrams(d.key, d.grams + 10)} aria-label="Increase">+</button>
                        </div>
                        <button className="btn btn-secondary btn-sm" onClick={() => { setPickerTarget(idx); setFoodPickerOpen(true); }}>
                          <Search size={13} /> Change
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => { setPickerTarget(null); setFoodPickerOpen(true); }}>
                <Plus size={14} /> Add food
              </button>
            </div>

            {draftTotals && (
              <div className="scan-totals">
                <div><span className="stat-meta">Calories</span><strong>{Math.round(draftTotals.calories)}</strong></div>
                <div><span className="stat-meta">Protein</span><strong>{round(draftTotals.protein_g, 1)}g</strong></div>
                <div><span className="stat-meta">Carbs</span><strong>{round(draftTotals.carbs_g, 1)}g</strong></div>
                <div><span className="stat-meta">Fat</span><strong>{round(draftTotals.fat_g, 1)}g</strong></div>
                <div><span className="stat-meta">Fiber</span><strong>{round(draftTotals.fiber_g, 1)}g</strong></div>
              </div>
            )}

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setManualOpen(false)}>Cancel</button>
              <button className="btn" onClick={saveManualMeal} disabled={saving}>
                <Check size={16} /> {saving ? "Saving…" : "Save meal"}
              </button>
            </div>

            {foodPickerOpen && (
              <div className="picker-overlay">
                <div className="picker">
                  <div className="picker-head">
                    <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{pickerTarget !== null ? "Change food" : "Add food"}</span>
                    <button className="icon-btn" onClick={() => { setFoodPickerOpen(false); setPickerTarget(null); }} aria-label="Close">
                      <X size={16} color="var(--text-muted)" />
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <input
                      className="form-input"
                      style={{ flex: 1 }}
                      placeholder="Barcode (e.g. 012345678905)"
                      aria-label="Barcode"
                      inputMode="numeric"
                      value={barcodeCode}
                      onChange={(e) => setBarcodeCode(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void lookupBarcodeCode(barcodeCode); }}
                    />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void lookupBarcodeCode(barcodeCode)}>
                      Look up
                    </button>
                    {canScan && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScanning((v) => !v)}>
                        {scanning ? "Stop scan" : "Scan"}
                      </button>
                    )}
                  </div>
                  {barcodeError && <p className="form-error" role="alert"><span>{barcodeError}</span></p>}
                  <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={openCustomForCreate}>
                      <Plus size={14} /> Create custom food
                    </button>
                  </div>
                  {scanning && (
                    <BarcodeScanner
                      onDetected={(code) => { setScanning(false); setBarcodeCode(code); void lookupBarcodeCode(code); }}
                      onClose={() => setScanning(false)}
                    />
                  )}
                  <div style={{ position: "relative", marginBottom: 12 }}>
                    <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
                    <input className="form-input" style={{ paddingLeft: 36 }} placeholder="Search the nutrition database" value={foodSearch} onChange={(e) => setFoodSearch(e.target.value)} autoFocus />
                  </div>
                  <div className="picker-list">
                    {filteredFoods.map((f) => (
                      <div key={f.id} className="picker-item" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <button
                          type="button"
                          style={{ flex: 1, background: "none", border: "none", textAlign: "left", cursor: "pointer", display: "flex", flexDirection: "column", gap: 3, padding: 0 }}
                          onClick={() => addDraft(f)}
                        >
                          <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{f.name}</span>
                          <span className="stat-meta">{f.calories} kcal · {f.protein_g}g protein per 100g</span>
                        </button>
                        {f.source === "custom" && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Edit ${f.name}`}
                              onClick={() => openCustomForEdit(f)}
                            >
                              <Pencil size={15} color="var(--text-muted)" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={`Delete ${f.name}`}
                              onClick={() => void deleteCustom(f)}
                            >
                              <Trash2 size={15} color="var(--danger)" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                    {filteredFoods.length === 0 && (
                      <p style={{ color: "var(--text-faint)", fontSize: 14, textAlign: "center", padding: 20 }}>No matching food found.</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {customOpen && (
              <Modal
                title={customEditingId ? "Edit custom food" : "Create custom food"}
                onClose={() => { setCustomOpen(false); setCustomEditingId(null); }}
              >
                <div className="flex-col" style={{ gap: 14 }}>
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
                    Your own food, saved to your personal list. Values are per 100 g — the same basis as the catalog. Barcode is optional.
                  </p>
                  {customError && <div className="form-error" role="alert"><span>{customError}</span></div>}
                  <div className="form-group">
                    <label className="form-label">Name</label>
                    <input
                      className="form-input"
                      placeholder="e.g. Mom's curry sauce"
                      value={customForm.name}
                      onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Barcode (optional)</label>
                    <input
                      className="form-input"
                      placeholder="e.g. 012345678905"
                      inputMode="numeric"
                      value={customForm.barcode}
                      onChange={(e) => setCustomForm({ ...customForm, barcode: e.target.value })}
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Calories per 100 g</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Calories per 100 g" value={customForm.calories} onChange={(e) => setCustomForm({ ...customForm, calories: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Protein per 100 g (g)</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Protein per 100 g" value={customForm.protein_g} onChange={(e) => setCustomForm({ ...customForm, protein_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Carbs per 100 g (g)</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Carbs per 100 g" value={customForm.carbs_g} onChange={(e) => setCustomForm({ ...customForm, carbs_g: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Fat per 100 g (g)</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Fat per 100 g" value={customForm.fat_g} onChange={(e) => setCustomForm({ ...customForm, fat_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">Fiber per 100 g (g)</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Fiber per 100 g" value={customForm.fiber_g} onChange={(e) => setCustomForm({ ...customForm, fiber_g: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">Sugar per 100 g (g)</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Sugar per 100 g" value={customForm.sugar_g} onChange={(e) => setCustomForm({ ...customForm, sugar_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-group">
                    <label className="form-label">Sodium per 100 g (mg)</label>
                    <input className="form-input" type="number" min={0} inputMode="decimal" aria-label="Sodium per 100 g" value={customForm.sodium_mg} onChange={(e) => setCustomForm({ ...customForm, sodium_mg: e.target.value })} />
                  </div>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                    <button className="btn btn-secondary" onClick={() => { setCustomOpen(false); setCustomEditingId(null); }}>Cancel</button>
                    <button className="btn" onClick={() => void saveCustomFood()} disabled={customSaving}>
                      {customSaving ? "Saving…" : customEditingId ? "Save changes" : "Create food"}
                    </button>
                  </div>
                </div>
              </Modal>
            )}
          </div>
        </Modal>
      )}

      {scannerOpen && (
        <FoodScannerModal foods={foods} onClose={() => setScannerOpen(false)} onSaved={onRefresh} />
      )}
    </div>
  );
}

function MacroCard({
  icon, label, value, unit, color, target,
}: {
  icon: React.ReactNode; label: string; value: number; unit: string; color: string; target: number;
}) {
  const pct = target > 0 ? Math.round((value / target) * 100) : 0;
  return (
    <div className="card">
      <div className="stat-tile-top" style={{ marginBottom: 10 }}>
        <span className="stat-label">{label}</span>
        <div className="stat-icon" style={{ background: `color-mix(in srgb, ${color} 13%, transparent)`, color }}>{icon}</div>
      </div>
      <div style={{ fontSize: 24, fontWeight: 800, color: "var(--text-primary)", marginBottom: 8 }}>
        {Math.round(value).toLocaleString()} <span className="stat-unit">{unit}</span>
      </div>
      <div className="stat-bar" style={{ marginBottom: 6 }}>
        <div className="stat-bar-fill" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
      </div>
      <span className="stat-meta">{pct}% of target</span>
    </div>
  );
}

function offsetDays(days: number): string {
  // Walks the offset in local time and formats it locally, sharing the basis todayISO uses.
  // toISOString() converts to UTC first, so for anyone east of UTC the early hours of the morning
  // would count as the previous day and the week window would start a day early.
  return dateOffset(days);
}



