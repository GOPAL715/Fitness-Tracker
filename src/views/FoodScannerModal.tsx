import { useMemo, useRef, useState } from "react";
import { Camera, Upload, Sparkles, Check, Trash2, Search, Plus, AlertTriangle, RefreshCw, X } from "lucide-react";
import { MEAL_TYPES } from "../lib/domain";
import { analyzeFoodPhoto, correctScanItems, confirmFoodScan, deleteScanItem } from "../lib/api/foodScannerApi";
import type { Food } from "../lib/types";
import { Modal } from "../components/ui";
import { calculateNutrition, isValidImageFile, compressImage, sumNutrition } from "../lib/nutrition";
import { confidenceLabel, needsReview } from "../lib/foodScan";
import { findCatalogFood } from "../lib/foodMatch";
import { mapScanError, type ScanErrorKind } from "../lib/foodScanErrors";
import { todayISO, round } from "../lib/utils";
import { useLocale } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales";

type DraftItem = {
  key: string;
  itemId: string;
  food_id: string | null;
  food_name: string;
  grams: number;
  confidence: number | null;
  user_edited: boolean;
  needs_sync: boolean;
};

type Props = { foods: Food[]; onClose: () => void; onSaved: () => void };
type Stage = "choose" | "preview" | "analyzing" | "review";

let counter = 0;
const nextKey = () => `i${++counter}`;

export default function FoodScannerModal({ foods, onClose, onSaved }: Props) {
  const { t } = useLocale();
  const scanErr = (kind: ScanErrorKind | null): string =>
    t(({ temporary_provider_unavailable: "scanner.errTemporary", configuration: "scanner.errConfiguration", invalid_request: "scanner.errInvalid", no_food_detected: "scanner.errNoFood" })[kind ?? "invalid_request"] as TranslationKey);
  const mealTypeLabel = (value: string) =>
    t(({ Breakfast: "nutrition.typeBreakfast", Lunch: "nutrition.typeLunch", Dinner: "nutrition.typeDinner", Snack: "nutrition.typeSnack" })[value] as TranslationKey | undefined ?? (value as TranslationKey), {});
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const [stage, setStage] = useState<Stage>("choose");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [items, setItems] = useState<DraftItem[]>([]);
  const [mealType, setMealType] = useState<string>("Lunch");
  const [scanId, setScanId] = useState<string | null>(null);
  const [aiModel, setAiModel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<ScanErrorKind | null>(null);
  const [recordedProviderError, setRecordedProviderError] = useState(false);
  const [notConfigured, setNotConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progressStep, setProgressStep] = useState(0);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [foodSearch, setFoodSearch] = useState("");

  const totals = useMemo(() => {
    return sumNutrition(
      items.map((i) => {
        const food = foods.find((f) => f.id === i.food_id);
        if (!food) return { calories: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugar_g: 0, sodium_mg: 0 };
        return calculateNutrition(food, i.grams);
      })
    );
  }, [items, foods]);

  const filteredFoods = useMemo(() => {
    const needle = foodSearch.trim().toLowerCase();
    if (!needle) return foods.slice(0, 30);
    return foods.filter((f) => f.name.toLowerCase().includes(needle) || f.category.toLowerCase().includes(needle)).slice(0, 30);
  }, [foods, foodSearch]);

  function handleFile(selected: File | undefined) {
    if (!selected) return;
    const check = isValidImageFile(selected);
    if (!check.ok) {
      setError(t("scanner.imageInvalid"));
      setErrorKind("invalid_request");
      return;
    }
    setError(null);
    setErrorKind(null);
    setRecordedProviderError(false);
    setNotConfigured(false);
    setFile(selected);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(URL.createObjectURL(selected));
    setStage("preview");
  }

  async function analyze() {
    if (!file) return;
    setStage("analyzing"); setProgressStep(1); setError(null); setErrorKind(null); setRecordedProviderError(false);
    let payload: Awaited<ReturnType<typeof analyzeFoodPhoto>> | undefined;
    try {
      const compressed = await compressImage(file);
      payload = await analyzeFoodPhoto(compressed);
      const rows = Array.isArray(payload?.items) ? payload.items : [];
      if (rows.length === 0) {
        // The server sends a safe code and message; only those are used to choose the message.
        const view = mapScanError(new Error(typeof payload?.error === "string" ? payload.error : ""), payload);
        setError(scanErr(view.kind));
        setErrorKind(view.kind);
        setRecordedProviderError(true);
        setNotConfigured(view.kind === "configuration");
        setStage("preview");
        return;
      }
      setScanId(payload.id ?? null);
      setAiModel(payload.model ?? null);
      // The item id comes from the server and is what a correction is addressed by, so two items
      // that happen to share a name are still corrected independently.
      setItems(rows.map((row) => {
        const matched = row.foodId ? foods.find((food) => food.id === row.foodId) : findCatalogFood(row.name || "", foods);
        return {
          key: nextKey(),
          itemId: row.id,
          food_id: matched?.id ?? row.foodId ?? null,
          food_name: matched?.name ?? row.name ?? t("scanner.unknownFood"),
          grams: Number(row.grams ?? 100),
          confidence: row.confidence == null ? null : Number(row.confidence),
          user_edited: false,
          needs_sync: !row.foodId && Boolean(matched),
        };
      }));
      setStage("review");
    } catch (e) {
      // Never render a raw provider response: ApiError may carry one in message/details.
      const view = mapScanError(e, payload);
      setError(scanErr(view.kind));
      setErrorKind(view.kind);
      setRecordedProviderError(true);
      setNotConfigured(view.kind === "configuration");
      setStage("preview");
    }
  }
  function updateGrams(key: string, grams: number) {
    setItems((prev) =>
      prev.map((i) => (i.key === key ? { ...i, grams: Math.max(1, Math.min(5000, Number.isFinite(grams) ? grams : i.grams)), user_edited: true } : i))
    );
  }

  async function removeItem(key: string) {
    const item = items.find((i) => i.key === key);
    if (!item) return;
    // The server owns the detected rows and inserts every remaining one into the meal. Delete
    // there first, otherwise a locally removed item would silently reappear in the saved meal.
    if (scanId && item.itemId) {
      setSaving(true);
      try {
        await deleteScanItem(scanId, item.itemId);
      } catch (e) {
        setErrorKind(null);
        setError(e instanceof Error ? e.message : t("scanner.removeItemError"));
        setSaving(false);
        return;
      }
      setSaving(false);
    }
    setItems((prev) => prev.filter((i) => i.key !== key));
  }

  function changeFood(key: string, food: Food) {
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, food_id: food.id, food_name: food.name, user_edited: true } : i)));
    setEditingKey(null);
    setFoodSearch("");
  }


  /**
   * Confirms the scan through the server, in the two steps the server owns.
   *
   * <p>Corrections go out addressed by item id, and confirmation is a single transactional call that
   * creates the meal and its items together. This used to insert a meal, then its items, then patch
   * the scan, all from the browser, so a failure part way through left a meal with no items and a
   * scan pointing at it. The server also derives the totals, so the numbers shown here and the
   * numbers stored cannot drift apart.
   */
  async function confirmMeal() {
    if (!scanId || items.length === 0) return;
    const unmatched = items.filter((i) => !i.food_id);
    if (unmatched.length > 0) {
      setError(t("scanner.unmatchedItems"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Sync every resolved item before confirmation. This also repairs server-side scans
      // created before the client catalog fallback resolved their names. The browser may have matched a
      // provider name to the catalog even when the initial server-side exact lookup did not.
      const corrections = items
        .filter((i) => i.user_edited || i.needs_sync)
        .map((i) => ({ itemId: i.itemId, foodId: i.food_id, name: i.food_name, grams: i.grams }));
      if (corrections.length > 0) await correctScanItems(scanId, corrections);
      await confirmFoodScan(scanId, { mealDate: todayISO(), mealType: mealType.toUpperCase() });
      onSaved();
      onClose();
    } catch (e) {
      setErrorKind(null);
      setRecordedProviderError(true);
      setError(e instanceof Error ? e.message : t("scanner.saveError"));
    } finally {
      setSaving(false);
    }
  }


  const analysisSteps = [t("scanner.stepDetecting"), t("scanner.stepPortions"), t("scanner.stepNutrition"), t("scanner.stepCalculating")];

  return (
    <Modal title={t("scanner.title")} onClose={onClose}>
      <div className="flex-col" style={{ gap: 16 }}>
        {error && (
          <div className="form-error" role="alert" aria-live="polite"
               data-scan-error-kind={errorKind ?? undefined}>
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        )}

        {recordedProviderError && (
          <button className="btn btn-secondary" type="button" onClick={analyze}>
            <RefreshCw size={15} /> {t("scanner.retryScan")}
          </button>
        )}

        {notConfigured && (
          <div className="info-note">
            {t("scanner.notConfiguredNote")}
          </div>
        )}

        {stage === "choose" && (
          <div className="scanner-choose">
            <p style={{ fontSize: 14, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
              {t("scanner.chooseIntro")}
            </p>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button className="btn" onClick={() => cameraInput.current?.click()}>
                <Camera size={16} /> {t("scanner.takePhoto")}
              </button>
              <button className="btn btn-secondary" onClick={() => fileInput.current?.click()}>
                <Upload size={16} /> {t("scanner.uploadPhoto")}
              </button>
            </div>
            <input data-testid="scanner-camera" ref={cameraInput} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={(e) => handleFile(e.target.files?.[0])} />
            <input data-testid="scanner-file" ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => handleFile(e.target.files?.[0])} />
          </div>
        )}

        {stage === "preview" && previewUrl && (
          <div className="flex-col" style={{ gap: 14 }}>
            <img src={previewUrl} alt={t("scanner.mealPreviewAlt")} className="scan-preview" />
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button className="btn btn-secondary" onClick={() => { setFile(null); setPreviewUrl(null); setStage("choose"); }}>
                {t("scanner.retake")}
              </button>
              <button className="btn" onClick={analyze}>
                <Sparkles size={16} /> {t("scanner.analyzeFood")}
              </button>
            </div>
          </div>
        )}

        {stage === "analyzing" && (
          <div className="flex-col" style={{ gap: 14, alignItems: "center", padding: "20px 0" }}>
            {previewUrl && <img src={previewUrl} alt={t("scanner.analyzingAlt")} className="scan-preview" style={{ maxHeight: 180 }} />}
            <span className="spinner" />
            <div className="scan-steps">
              {analysisSteps.map((s, i) => (
                <div key={s} className={`scan-step ${i <= progressStep ? "scan-step-done" : ""}`}>
                  {i < progressStep ? <Check size={14} color="var(--success)" /> : <span className="scan-dot" />}
                  <span>{s}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {stage === "review" && (
          <div className="flex-col" style={{ gap: 14 }}>
            {previewUrl && <img src={previewUrl} alt={t("scanner.reviewAlt")} className="scan-preview" style={{ maxHeight: 160 }} />}

            <div className="form-group">
              <label className="form-label">{t("scanner.whichMeal")}</label>
              <select className="form-select" value={mealType} onChange={(e) => setMealType(e.target.value)}>
                {MEAL_TYPES.map((value) => <option key={value} value={value}>{mealTypeLabel(value)}</option>)}
              </select>
            </div>

            {needsReview(items) && (
              <div className="warn-note">{t("scanner.uncertainNote")}</div>
            )}

            <div className="flex-col" style={{ gap: 10 }}>
              {items.map((item) => {
                const food = foods.find((f) => f.id === item.food_id);
                const values = food ? calculateNutrition(food, item.grams) : null;
                const conf = confidenceLabel(item.confidence);
                return (
                  <div key={item.key} className="scan-item">
                    <div className="scan-item-head">
                      <div style={{ minWidth: 0 }}>
                        <div className="scan-item-name">{item.food_name}</div>
                        <div className="scan-item-meta">
                          {item.confidence !== null && (
                            <span className={`conf conf-${conf.tone}`}>{Math.round(item.confidence * 100)}% · {t(({ high: "scanner.confHigh", medium: "scanner.confMedium", low: "scanner.confLow" })[conf.tone] as TranslationKey)}</span>
                          )}
                          {item.user_edited && <span className="conf conf-edited">{t("scanner.editedByYou")}</span>}
                        </div>
                      </div>
                      <button className="icon-btn" onClick={() => void removeItem(item.key)}
                              disabled={saving} aria-label={t("scanner.removeItemAria", { name: item.food_name })}>
                        <Trash2 size={15} color="var(--danger)" />
                      </button>
                    </div>

                    <div className="scan-item-controls">
                      <div className="portion-control">
                        <button className="portion-btn" onClick={() => updateGrams(item.key, item.grams - 10)} aria-label={t("scanner.decreasePortion")}>−</button>
                        <input className="form-input portion-input" type="number" min={1} max={5000} value={Math.round(item.grams)} onChange={(e) => updateGrams(item.key, Number(e.target.value))} aria-label={t("scanner.gramsAria")} />
                        <span className="portion-unit">g</span>
                        <button className="portion-btn" onClick={() => updateGrams(item.key, item.grams + 10)} aria-label={t("scanner.increasePortion")}>+</button>
                      </div>
                      <button className="btn btn-secondary btn-sm" onClick={() => setEditingKey(editingKey === item.key ? null : item.key)}>
                        <Search size={13} /> {t("scanner.changeFood")}
                      </button>
                    </div>

                    {values && (
                      <div className="scan-item-nutrition">
                        <span>≈{Math.round(values.calories)} kcal</span>
                        <span>{t("nutrition.proteinLine", { value: round(values.protein_g, 1) })}</span>
                        <span>{t("nutrition.carbsLine", { value: round(values.carbs_g, 1) })}</span>
                        <span>{t("nutrition.fatLine", { value: round(values.fat_g, 1) })}</span>
                      </div>
                    )}
                    {!food && (
                      <p className="scan-item-warn">
                        {t("scanner.noMatchWarn")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="scan-totals">
              <div><span className="stat-meta">{t("scanner.estCalories")}</span><strong>{Math.round(totals.calories)} kcal</strong></div>
              <div><span className="stat-meta">{t("today.protein")}</span><strong>{round(totals.protein_g, 1)} g</strong></div>
              <div><span className="stat-meta">{t("today.carbs")}</span><strong>{round(totals.carbs_g, 1)} g</strong></div>
              <div><span className="stat-meta">{t("today.fat")}</span><strong>{round(totals.fat_g, 1)} g</strong></div>
            </div>

            <p className="estimate-note">{t("scanner.estimateNote")}</p>

            <div style={{ display: "flex", gap: 10, justifyContent: "space-between", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: 10 }}>
                <button className="btn btn-secondary" onClick={() => setStage("preview")}>
                  <RefreshCw size={15} /> {t("scanner.reanalyze")}
                </button>
                <button className="btn" onClick={confirmMeal} disabled={saving || items.length === 0}>
                  <Check size={16} /> {saving ? t("common.saving") : t("scanner.confirmMeal")}
                </button>
              </div>
            </div>

            {aiModel && <p className="stat-meta" style={{ textAlign: "right" }}>{t("scanner.analysedWith", { model: aiModel })}</p>}
          </div>
        )}

        {editingKey && (
          <div className="picker-overlay">
            <div className="picker">
              <div className="picker-head">
                <span style={{ fontWeight: 700, color: "var(--text-primary)" }}>{t("scanner.changeFoodTitle")}</span>
                <button className="icon-btn picker-close" type="button"
                        onClick={() => { setEditingKey(null); setFoodSearch(""); }}
                        aria-label={t("scanner.closePickerAria")}>
                  <X size={16} color="var(--text-muted)" />
                </button>
              </div>
              <div style={{ position: "relative", marginBottom: 12 }}>
                <Search size={16} color="var(--text-faint)" style={{ position: "absolute", left: 12, top: 12 }} />
                <input className="form-input" style={{ paddingLeft: 36 }} placeholder={t("scanner.searchPlaceholder")} value={foodSearch} onChange={(e) => setFoodSearch(e.target.value)} autoFocus />
              </div>
              <div className="picker-list">
                {filteredFoods.map((f) => (
                  <button key={f.id} className="picker-item" onClick={() => changeFood(editingKey, f)}>
                    <span style={{ fontWeight: 600, color: "var(--text-primary)" }}>{f.name}</span>
                    <span className="stat-meta">{t("nutrition.foodPer100g", { calories: f.calories, protein: f.protein_g })}</span>
                  </button>
                ))}
                {filteredFoods.length === 0 && (
                  <p style={{ color: "var(--text-faint)", fontSize: 14, textAlign: "center", padding: 20 }}>{t("scanner.noMatchPicker")}</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}





