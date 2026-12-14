import { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, Trash2, Flame, Beef, Droplets, Utensils, Coffee, Sun, Moon,
  Camera, Search, X, Check, AlertTriangle, Pencil, Mic,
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
import { FastingPanel } from "../components/FastingPanel";
import { startVoiceSearch, voiceSupported, type VoiceSession } from "../lib/voice";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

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
  const { t, locale } = useLocale();
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const voiceSessionRef = useRef<VoiceSession | null>(null);

  useEffect(() => () => { voiceSessionRef.current?.stop(); }, []);

  function toggleVoiceSearch() {
    if (listening) {
      voiceSessionRef.current?.stop();
      setListening(false);
      return;
    }
    if (!voiceSupported()) {
      setVoiceError(t("voice.unsupported"));
      return;
    }
    setVoiceError(null);
    setListening(true);
    voiceSessionRef.current = startVoiceSearch(
      locale,
      (text) => setFoodSearch(text),
      () => { setListening(false); voiceSessionRef.current = null; },
    );
    if (!voiceSessionRef.current) setListening(false);
  }
  const mealTypeLabel = (value: string) =>
    t(({ Breakfast: "nutrition.typeBreakfast", Lunch: "nutrition.typeLunch", Dinner: "nutrition.typeDinner", Snack: "nutrition.typeSnack" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {});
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
    fiber_g: "", sugar_g: "", sodium_mg: "", vitamin_c_mg: "", calcium_mg: "",
    iron_mg: "", potassium_mg: "", vitamin_a_ug: "",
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

  /**
   * Micronutrient totals for today, straight from the stored meal rows. A value that no meal
   * recorded stays null so the panel can say "not recorded" instead of showing a false zero.
   */
  const todayMicros = useMemo(() => {
    const sum = (key: "vitamin_c_mg" | "calcium_mg" | "iron_mg" | "potassium_mg" | "vitamin_a_ug") => {
      let total: number | null = null;
      for (const m of todayMeals) {
        const v = m[key];
        if (typeof v === "number" && Number.isFinite(v)) total = round((total ?? 0) + v, 2);
      }
      return total;
    };
    return {
      vitamin_c_mg: sum("vitamin_c_mg"),
      calcium_mg: sum("calcium_mg"),
      iron_mg: sum("iron_mg"),
      potassium_mg: sum("potassium_mg"),
      vitamin_a_ug: sum("vitamin_a_ug"),
    };
  }, [todayMeals]);
  const hasMicros = Object.values(todayMicros).some((v) => v !== null);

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
      vitamin_c_mg: num(food.vitamin_c_mg),
      calcium_mg: num(food.calcium_mg),
      iron_mg: num(food.iron_mg),
      potassium_mg: num(food.potassium_mg),
      vitamin_a_ug: num(food.vitamin_a_ug),
    });
    setCustomError(null);
    setCustomOpen(true);
  }

  async function saveCustomFood() {
    const name = customForm.name.trim();
    if (!name) { setCustomError(t("nutrition.customNameRequired")); return; }
    const calories = Number(customForm.calories);
    if (!Number.isFinite(calories) || calories < 0) {
      setCustomError(t("nutrition.customCaloriesRequired"));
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
    const vitamin_c_mg = optional("Vitamin C", customForm.vitamin_c_mg);
    const calcium_mg = optional("Calcium", customForm.calcium_mg);
    const iron_mg = optional("Iron", customForm.iron_mg);
    const potassium_mg = optional("Potassium", customForm.potassium_mg);
    const vitamin_a_ug = optional("Vitamin A", customForm.vitamin_a_ug);
    if ([protein_g, carbs_g, fat_g, fiber_g, sugar_g, sodium_mg].includes("invalid")) {
      setCustomError(t("nutrition.customMacroInvalid"));
      return;
    }
    if ([vitamin_c_mg, calcium_mg, iron_mg, potassium_mg, vitamin_a_ug].includes("invalid")) {
      setCustomError(t("nutrition.microsCustomInvalid"));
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
        vitamin_c_mg, calcium_mg, iron_mg, potassium_mg, vitamin_a_ug,
      };
      const saved = customEditingId
        ? await updateCustomFood<Food>(customEditingId, payload)
        : await createCustomFood<Food>(payload);
      const editingId = customEditingId;
      setCustomOpen(false);
      setCustomEditingId(null);
      setCustomForm({ name: "", barcode: "", calories: "", protein_g: "", carbs_g: "", fat_g: "", fiber_g: "", sugar_g: "", sodium_mg: "", vitamin_c_mg: "", calcium_mg: "", iron_mg: "", potassium_mg: "", vitamin_a_ug: "" });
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
        : t("nutrition.customSaveError"));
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
        : t("nutrition.customDeleteError"));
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
        setBarcodeError(t("nutrition.barcodeNotFound"));
      }
    } catch {
      setBarcodeError(t("nutrition.barcodeNotFoundRetry"));
    }
  }

  function setGrams(key: string, grams: number) {
    setDrafts((prev) =>
      prev.map((d) => (d.key === key ? { ...d, grams: Math.max(1, Math.min(5000, Number.isFinite(grams) ? grams : d.grams)) } : d))
    );
  }

  async function saveManualMeal() {
    if (drafts.length === 0) {
      setError(t("nutrition.mealItemsRequired"));
      return;
    }
    const name = mealForm.name.trim() || drafts.map((d) => d.food.name).slice(0, 3).join(", ");
    const values = sumNutrition(drafts.map((d) => calculateNutrition(d.food, d.grams)));

    setSaving(true);
    setError(null);

    try {
      await completeMeal({ meal: { meal_date: today, meal_type: mealForm.meal_type.toUpperCase(), name, source: 'manual' }, items: drafts.map((d) => ({ food_id: d.food.id, grams: d.grams, quantity: 1 })) });
    } catch { setSaving(false); setError(t("nutrition.mealSaveError")); return; }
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
      setError(t("nutrition.mealDeleteError"));
      return;
    }
    setError(null);
    onRefresh();
    if (meal && snapshot.length > 0 && snapshot.every((i) => i.food_id)) {
      offerUndo(t("nutrition.deletedMeal", { name: meal.name }), async () => {
        try {
          await completeMeal({
            meal: { meal_date: meal.meal_date, meal_type: meal.meal_type, name: meal.name, source: "manual" },
            items: snapshot.map((i) => ({ food_id: i.food_id, grams: i.grams ?? 100, quantity: i.quantity ?? 1 })),
          });
          onRefresh();
        } catch {
          setError(t("nutrition.mealRestoreError"));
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
      setError(t("nutrition.mealNoFoods"));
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
      setError(t("nutrition.mealRepeatError"));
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
        <SectionHeader title={t("nutrition.title")} subtitle={t("nutrition.subtitle")} />
      {undoOffer && <UndoBanner message={undoOffer.message} onUndo={() => void runUndo()} onDismiss={dismissUndo} />}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn" onClick={() => setScannerOpen(true)}>
            <Camera size={16} /> {t("nutrition.scanFood")}
          </button>
          <button className="btn btn-secondary" onClick={openManual}>
            <Plus size={16} /> {t("nutrition.manualEntry")}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="ring-wrap" style={{ justifyContent: "space-around", flexWrap: "wrap", gap: 28 }}>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={totals.calories} max={calorieTarget} size={130} stroke={12} color="var(--warning)" sublabel={t("nutrition.caloriesSub")} />
            <span className="stat-meta">{t("nutrition.remaining", { remaining: Math.max(0, calorieTarget - totals.calories) })}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={totals.protein} max={proteinTarget} size={130} stroke={12} color="var(--accent)" sublabel={t("nutrition.proteinSub")} />
            <span className="stat-meta">{t("nutrition.proteinOf", { value: totals.protein, target: proteinTarget })}</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
            <ProgressRing value={todayMetric?.water_oz ?? 0} max={waterTarget} size={130} stroke={12} color="var(--cyan)" sublabel={t("nutrition.waterSub")} />
            <span className="stat-meta">{t("nutrition.waterOf", { value: todayMetric?.water_oz ?? 0, target: waterTarget })}</span>
          </div>
        </div>
      </div>

      <div className="grid-4">
        <MacroCard icon={<Flame size={18} />} label={t("nutrition.calories")} value={totals.calories} unit="kcal" color="var(--warning)" target={calorieTarget} />
        <MacroCard icon={<Beef size={18} />} label={t("today.protein")} value={totals.protein} unit="g" color="var(--accent)" target={proteinTarget} />
        <MacroCard icon={<Utensils size={18} />} label={t("today.carbs")} value={totals.carbs} unit="g" color="var(--success)" target={Math.round(calorieTarget * 0.45 / 4)} />
        <MacroCard icon={<Droplets size={18} />} label={t("today.fat")} value={totals.fat} unit="g" color="var(--violet)" target={Math.round(calorieTarget * 0.28 / 9)} />
      </div>

      <div className="card">
        <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 4px" }}>{t("nutrition.microsToday")}</h3>
        <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "0 0 14px", lineHeight: 1.5 }}>{t("nutrition.microsNote")}</p>
        {hasMicros ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(120px, 1fr))", gap: 16 }}>
            {([
              ["vitamin_c_mg", "nutrition.vitaminCShort", "mg"],
              ["calcium_mg", "nutrition.calciumShort", "mg"],
              ["iron_mg", "nutrition.ironShort", "mg"],
              ["potassium_mg", "nutrition.potassiumShort", "mg"],
              ["vitamin_a_ug", "nutrition.vitaminAShort", "µg"],
            ] as const).map(([key, label, unit]) => {
              const v = todayMicros[key];
              return (
                <div key={key}>
                  <div style={{ fontSize: v === null ? 13 : 20, fontWeight: v === null ? 600 : 800, color: v === null ? "var(--text-muted)" : "var(--text-primary)" }}>
                    {v === null ? t("today.notRecorded") : `${round(v, 1)} ${unit}`}
                  </div>
                  <span className="stat-meta">{t(label)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <p style={{ fontSize: 13, color: "var(--text-faint)", margin: 0 }}>{t("nutrition.microsNone")}</p>
        )}
      </div>

      <FastingPanel />

      <div>
        <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 12px" }}>{t("nutrition.todayMeals")}</h3>
        {todayMeals.length === 0 ? (
          <div className="card">
            <EmptyState
              icon={<Utensils size={28} color="var(--text-faint)" />}
              title={t("nutrition.noMealsTitle")}
              message={t("nutrition.noMealsMsg")}
              action={
                <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  <button className="btn btn-sm" onClick={() => setScannerOpen(true)}>
                    <Camera size={14} /> {t("nutrition.scanFoodBtn")}
                  </button>
                  <button className="btn btn-secondary btn-sm" onClick={openManual}>
                    <Plus size={14} /> {t("nutrition.manualEntry")}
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
                        <span>{mealTypeLabel(m.meal_type)}</span>
                        <span>{m.calories} kcal</span>
                        <span>{t("nutrition.proteinLine", { value: m.protein_g })}</span>
                        <span>{t("nutrition.carbsLine", { value: m.carbs_g })}</span>
                        <span>{t("nutrition.fatLine", { value: m.fat_g })}</span>
                        {m.source === "scanner" && (
                          <span className="badge" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)", color: "var(--accent)" }}>
                            <Camera size={11} /> {t("nutrition.aiScanned")}
                          </span>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {items.length > 0 && (
                        <button className="btn btn-secondary btn-sm" onClick={() => setExpanded(isOpen ? null : m.id)}>
                          {isOpen ? t("nutrition.hideBtn") : t(items.length === 1 ? "nutrition.itemsCountOne" : "nutrition.itemsCount", { count: items.length })}
                        </button>
                      )}
                      <button className="btn btn-secondary btn-sm" onClick={() => deleteMeal(m.id)} aria-label={t("nutrition.deleteMealAria")}>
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
                            {Math.round(i.calories)} kcal · {t("nutrition.proteinLine", { value: round(i.protein_g, 1) })}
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
          <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-secondary)", margin: "0 0 4px" }}>{t("nutrition.quickAdd")}</h3>
          <p style={{ fontSize: 13, color: "var(--text-muted)", margin: "0 0 12px" }}>{t("nutrition.quickAddNote")}</p>
          <div className="grid-3">
            {recentMeals.map((m) => (
              <button key={m.id} className="card" onClick={() => repeatMeal(m)} style={{ textAlign: "left", cursor: "pointer" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text-primary)" }}>{m.name}</span>
                  <Plus size={15} color="var(--accent)" />
                </div>
                <span className="stat-meta">{m.calories} kcal · {t("nutrition.proteinLine", { value: m.protein_g })} · {formatDate(m.meal_date)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card">
        <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 16px" }}>{t("nutrition.weekTitle")}</h3>
        <div className="grid-4">
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.calories / 7).toLocaleString()}</div><span className="stat-meta">{t("nutrition.avgCalories")}</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.protein / 7)}g</div><span className="stat-meta">{t("nutrition.avgProtein")}</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{Math.round(weekTotals.carbs / 7)}g</div><span className="stat-meta">{t("nutrition.avgCarbs")}</span></div>
          <div><div style={{ fontSize: 22, fontWeight: 800, color: "var(--text-primary)" }}>{fiberTotal}g</div><span className="stat-meta">{t("nutrition.fiberToday")}</span></div>
        </div>
      </div>

      {manualOpen && (
        <Modal title={t("nutrition.addMealTitle")} onClose={() => setManualOpen(false)}>
          <div className="flex-col" style={{ gap: 16 }}>
            {error && <div className="form-error" role="alert"><span>{error}</span></div>}

            <div className="form-row">
              <div className="form-group">
                <label className="form-label">{t("nutrition.mealTypeLabel")}</label>
                <select className="form-select" value={mealForm.meal_type} onChange={(e) => setMealForm({ ...mealForm, meal_type: e.target.value })}>
                  {MEAL_TYPES.map((value) => <option key={value} value={value}>{mealTypeLabel(value)}</option>)}
                </select>
              </div>
              <div className="form-group">
                <label className="form-label">{t("nutrition.mealNameLabel")}</label>
                <input className="form-input" placeholder={t("nutrition.mealNamePlaceholder")} value={mealForm.name} onChange={(e) => setMealForm({ ...mealForm, name: e.target.value })} />
              </div>
            </div>

            <div>
              <div className="stat-label" style={{ marginBottom: 8 }}>{t("nutrition.foodsInMeal")}</div>
              {drafts.length === 0 && (
                <p style={{ fontSize: 13, color: "var(--text-faint)", margin: "0 0 10px" }}>
                  {t("nutrition.searchDbHint")}
                </p>
              )}
              <div className="flex-col" style={{ gap: 8 }}>
                {drafts.map((d, idx) => {
                  const v = calculateNutrition(d.food, d.grams);
                  const microText = [
                    v.vitamin_c_mg != null ? `${t("nutrition.vitaminCShort")} ${round(v.vitamin_c_mg, 1)} mg` : null,
                    v.calcium_mg != null ? `${t("nutrition.calciumShort")} ${round(v.calcium_mg, 1)} mg` : null,
                    v.iron_mg != null ? `${t("nutrition.ironShort")} ${round(v.iron_mg, 1)} mg` : null,
                    v.potassium_mg != null ? `${t("nutrition.potassiumShort")} ${round(v.potassium_mg, 1)} mg` : null,
                    v.vitamin_a_ug != null ? `${t("nutrition.vitaminAShort")} ${round(v.vitamin_a_ug, 1)} µg` : null,
                  ].filter(Boolean).join(" · ");
                  return (
                    <div key={d.key} className="scan-item">
                      <div className="scan-item-head">
                        <div>
                          <div className="scan-item-name">{d.food.name}</div>
                          <div className="scan-item-nutrition" style={{ marginTop: 4 }}>
                            <span>≈{Math.round(v.calories)} kcal</span>
                            <span>{t("nutrition.proteinLine", { value: round(v.protein_g, 1) })}</span>
                          </div>
                          {microText && (
                            <div className="stat-meta" style={{ marginTop: 4, lineHeight: 1.5 }}>{microText}</div>
                          )}
                        </div>
                        <button className="icon-btn" onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))} aria-label={t("nutrition.removeItemAria")}>
                          <X size={15} color="var(--danger)" />
                        </button>
                      </div>
                      <div className="scan-item-controls">
                        <div className="portion-control">
                          <button className="portion-btn" onClick={() => setGrams(d.key, d.grams - 10)} aria-label={t("nutrition.decreaseAria")}>−</button>
                          <input className="form-input portion-input" type="number" min={1} value={Math.round(d.grams)} onChange={(e) => setGrams(d.key, Number(e.target.value))} aria-label={t("nutrition.gramsAria")} />
                          <span className="portion-unit">g</span>
                          <button className="portion-btn" onClick={() => setGrams(d.key, d.grams + 10)} aria-label={t("nutrition.increaseAria")}>+</button>
                        </div>
                        <button className="btn btn-secondary btn-sm" onClick={() => { setPickerTarget(idx); setFoodPickerOpen(true); }}>
                          <Search size={13} /> {t("nutrition.changeBtn")}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => { setPickerTarget(null); setFoodPickerOpen(true); }}>
                <Plus size={14} /> {t("nutrition.addFoodBtn")}
              </button>
            </div>

            {draftTotals && (
              <div className="scan-totals">
                <div><span className="stat-meta">{t("nutrition.calories")}</span><strong>{Math.round(draftTotals.calories)}</strong></div>
                <div><span className="stat-meta">{t("today.protein")}</span><strong>{round(draftTotals.protein_g, 1)}g</strong></div>
                <div><span className="stat-meta">{t("today.carbs")}</span><strong>{round(draftTotals.carbs_g, 1)}g</strong></div>
                <div><span className="stat-meta">{t("today.fat")}</span><strong>{round(draftTotals.fat_g, 1)}g</strong></div>
                <div><span className="stat-meta">{t("today.fiber")}</span><strong>{round(draftTotals.fiber_g, 1)}g</strong></div>
              </div>
            )}

            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button className="btn btn-secondary" onClick={() => setManualOpen(false)}>{t("common.cancel")}</button>
              <button className="btn" onClick={saveManualMeal} disabled={saving}>
                <Check size={16} /> {saving ? t("common.saving") : t("nutrition.saveMeal")}
              </button>
            </div>

            {foodPickerOpen && (
              <div className="picker-overlay">
                <div className="picker">
                  <div className="picker-head">
                    <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{pickerTarget !== null ? t("nutrition.pickerChange") : t("nutrition.pickerAdd")}</span>
                    <button className="icon-btn" onClick={() => { setFoodPickerOpen(false); setPickerTarget(null); }} aria-label={t("nutrition.closePickerAria")}>
                      <X size={16} color="var(--text-muted)" />
                    </button>
                  </div>
                  <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
                    <input
                      className="form-input"
                      style={{ flex: 1 }}
                      placeholder={t("nutrition.barcodePlaceholder")}
                      aria-label={t("nutrition.barcodeLabel")}
                      inputMode="numeric"
                      value={barcodeCode}
                      onChange={(e) => setBarcodeCode(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") void lookupBarcodeCode(barcodeCode); }}
                    />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void lookupBarcodeCode(barcodeCode)}>
                      {t("nutrition.lookupBtn")}
                    </button>
                    {canScan && (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setScanning((v) => !v)}>
                        {scanning ? t("nutrition.stopScanBtn") : t("nutrition.scanBtn")}
                      </button>
                    )}
                  </div>
                  {barcodeError && <p className="form-error" role="alert"><span>{barcodeError}</span></p>}
                  <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={openCustomForCreate}>
                      <Plus size={14} /> {t("nutrition.createCustomFood")}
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
                    <input className="form-input" style={{ paddingLeft: 36, paddingRight: 44 }} placeholder={t("nutrition.searchDbPlaceholder")} value={foodSearch} onChange={(e) => setFoodSearch(e.target.value)} autoFocus />
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ position: "absolute", right: 6, top: 4, color: listening ? "var(--danger-strong)" : undefined }}
                      aria-label={listening ? t("voice.stop") : t("voice.searchAria")}
                      aria-pressed={listening}
                      onClick={toggleVoiceSearch}
                    >
                      <Mic size={16} />
                    </button>
                  </div>
                  {listening && <p role="status" style={{ fontSize: 13, color: "var(--danger-strong)", margin: "0 0 12px" }}>{t("voice.listening")}</p>}
                  {voiceError && <p className="form-error" role="alert" style={{ marginBottom: 12 }}><span>{voiceError}</span></p>}
                  <div className="picker-list">
                    {filteredFoods.map((f) => (
                      <div key={f.id} className="picker-item" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <button
                          type="button"
                          style={{ flex: 1, background: "none", border: "none", textAlign: "left", cursor: "pointer", display: "flex", flexDirection: "column", gap: 3, padding: 0 }}
                          onClick={() => addDraft(f)}
                        >
                          <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{f.name}</span>
                          <span className="stat-meta">{t("nutrition.foodPer100g", { calories: f.calories, protein: f.protein_g })}</span>
                        </button>
                        {f.source === "custom" && (
                          <>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={t("nutrition.editFoodAria", { name: f.name })}
                              onClick={() => openCustomForEdit(f)}
                            >
                              <Pencil size={15} color="var(--text-muted)" />
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label={t("nutrition.deleteFoodAria", { name: f.name })}
                              onClick={() => void deleteCustom(f)}
                            >
                              <Trash2 size={15} color="var(--danger)" />
                            </button>
                          </>
                        )}
                      </div>
                    ))}
                    {filteredFoods.length === 0 && (
                      <p style={{ color: "var(--text-faint)", fontSize: 14, textAlign: "center", padding: 20 }}>{t("nutrition.noMatchingFood")}</p>
                    )}
                  </div>
                </div>
              </div>
            )}

            {customOpen && (
              <Modal
                title={customEditingId ? t("nutrition.customEditTitle") : t("nutrition.customCreateTitle")}
                onClose={() => { setCustomOpen(false); setCustomEditingId(null); }}
              >
                <div className="flex-col" style={{ gap: 14 }}>
                  <p style={{ fontSize: 13, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
                    {t("nutrition.customIntro")}
                  </p>
                  {customError && <div className="form-error" role="alert"><span>{customError}</span></div>}
                  <div className="form-group">
                    <label className="form-label">{t("nutrition.nameLabel")}</label>
                    <input
                      className="form-input"
                      placeholder={t("nutrition.namePlaceholder")}
                      value={customForm.name}
                      onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                    />
                  </div>
                  <div className="form-group">
                    <label className="form-label">{t("nutrition.barcodeOptLabel")}</label>
                    <input
                      className="form-input"
                      placeholder={t("nutrition.barcodePlaceholderShort")}
                      inputMode="numeric"
                      value={customForm.barcode}
                      onChange={(e) => setCustomForm({ ...customForm, barcode: e.target.value })}
                    />
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.calories100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.calories100Label")} value={customForm.calories} onChange={(e) => setCustomForm({ ...customForm, calories: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.protein100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.protein100Label")} value={customForm.protein_g} onChange={(e) => setCustomForm({ ...customForm, protein_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.carbs100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.carbs100Label")} value={customForm.carbs_g} onChange={(e) => setCustomForm({ ...customForm, carbs_g: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.fat100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.fat100Label")} value={customForm.fat_g} onChange={(e) => setCustomForm({ ...customForm, fat_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-row">
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.fiber100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.fiber100Label")} value={customForm.fiber_g} onChange={(e) => setCustomForm({ ...customForm, fiber_g: e.target.value })} />
                    </div>
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.sugar100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.sugar100Label")} value={customForm.sugar_g} onChange={(e) => setCustomForm({ ...customForm, sugar_g: e.target.value })} />
                    </div>
                  </div>
                  <div className="form-group">
                    <label className="form-label">{t("nutrition.sodium100Label")}</label>
                    <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.sodium100Label")} value={customForm.sodium_mg} onChange={(e) => setCustomForm({ ...customForm, sodium_mg: e.target.value })} />
                  </div>
                  <div>
                    <div className="stat-label" style={{ marginBottom: 8 }}>{t("nutrition.microsTitle")}</div>
                    <div className="form-row">
                      <div className="form-group">
                        <label className="form-label">{t("nutrition.vitaminC100Label")}</label>
                        <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.vitaminC100Label")} value={customForm.vitamin_c_mg} onChange={(e) => setCustomForm({ ...customForm, vitamin_c_mg: e.target.value })} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">{t("nutrition.calcium100Label")}</label>
                        <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.calcium100Label")} value={customForm.calcium_mg} onChange={(e) => setCustomForm({ ...customForm, calcium_mg: e.target.value })} />
                      </div>
                    </div>
                    <div className="form-row">
                      <div className="form-group">
                        <label className="form-label">{t("nutrition.iron100Label")}</label>
                        <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.iron100Label")} value={customForm.iron_mg} onChange={(e) => setCustomForm({ ...customForm, iron_mg: e.target.value })} />
                      </div>
                      <div className="form-group">
                        <label className="form-label">{t("nutrition.potassium100Label")}</label>
                        <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.potassium100Label")} value={customForm.potassium_mg} onChange={(e) => setCustomForm({ ...customForm, potassium_mg: e.target.value })} />
                      </div>
                    </div>
                    <div className="form-group">
                      <label className="form-label">{t("nutrition.vitaminA100Label")}</label>
                      <input className="form-input" type="number" min={0} inputMode="decimal" aria-label={t("nutrition.vitaminA100Label")} value={customForm.vitamin_a_ug} onChange={(e) => setCustomForm({ ...customForm, vitamin_a_ug: e.target.value })} />
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                    <button className="btn btn-secondary" onClick={() => { setCustomOpen(false); setCustomEditingId(null); }}>{t("common.cancel")}</button>
                    <button className="btn" onClick={() => void saveCustomFood()} disabled={customSaving}>
                      {customSaving ? t("common.saving") : customEditingId ? t("nutrition.saveChanges") : t("nutrition.createFood")}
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
  const { t } = useLocale();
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
      <span className="stat-meta">{t("nutrition.ofTarget", { pct })}</span>
    </div>
  );
}

function offsetDays(days: number): string {
  // Walks the offset in local time and formats it locally, sharing the basis todayISO uses.
  // toISOString() converts to UTC first, so for anyone east of UTC the early hours of the morning
  // would count as the previous day and the week window would start a day early.
  return dateOffset(days);
}



