import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, Check, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import type { ReviewConfidence, ReviewSettings, TrackerItem } from "../../types";
import {
  addLocalDays,
  clampReviewDays,
  DEFAULT_REVIEW_SETTINGS,
  defaultReviewDays,
  effectiveReviewSettings,
  MAX_REVIEW_DAYS,
  REVIEW_CONFIDENCE_OPTIONS,
} from "../../utils/workspaces";
import { DialogBackdrop } from "../workspace/DialogBackdrop";

const shortDate = (date: string) =>
  date
    ? new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      })
    : "—";

interface LogSolvePopoverProps {
  mode: "solve" | "reschedule";
  item: TrackerItem;
  anchor: HTMLElement;
  settings?: ReviewSettings;
  onConfirm: (payload: {
    confidence?: ReviewConfidence;
    reviewDays?: number;
    nextReview?: string;
    saveProblemInterval?: number | null;
  }) => void;
  onCustomizePresets: () => void;
  onClose: () => void;
}

export function LogSolvePopover({
  mode,
  item,
  anchor,
  settings,
  onConfirm,
  onCustomizePresets,
  onClose,
}: LogSolvePopoverProps) {
  const resolved = effectiveReviewSettings({ reviewSettings: settings });
  const problemDefault = defaultReviewDays(item, resolved);
  const hasProblemOverride = !!clampReviewDays(item.fields?.reviewIntervalDays);
  const now = new Date();
  const [customDays, setCustomDays] = useState(String(problemDefault));
  const [exactDate, setExactDate] = useState(() => addLocalDays(now, problemDefault));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [rememberForProblem, setRememberForProblem] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const place = () => {
      const pop = popRef.current;
      if (!pop || !anchor.isConnected) return;
      const aRect = anchor.getBoundingClientRect();
      const pRect = pop.getBoundingClientRect();
      const margin = 10;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let left = aRect.right - pRect.width;
      if (left < margin) left = margin;
      if (left + pRect.width > vw - margin) left = Math.max(margin, vw - pRect.width - margin);
      let top = aRect.bottom + 8;
      if (top + pRect.height > vh - margin) {
        top = Math.max(margin, aRect.top - pRect.height - 8);
      }
      setPos({ top, left, ready: true });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, showDatePicker]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popRef.current?.contains(target) || anchor.contains(target)) return;
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [anchor, onClose]);

  const submitDays = (days: number, confidence?: ReviewConfidence) => {
    const clamped = clampReviewDays(days, problemDefault)!;
    onConfirm({
      ...(confidence ? { confidence } : {}),
      reviewDays: clamped,
      ...(mode === "solve" && rememberForProblem ? { saveProblemInterval: clamped } : {}),
    });
    onClose();
  };

  const submitDate = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exactDate)) return;
    onConfirm({ nextReview: exactDate });
    onClose();
  };

  const parsedCustom = clampReviewDays(customDays);

  const popover = (
    <div
      ref={popRef}
      className="lc-review-pop"
      role="dialog"
      aria-label={mode === "solve" ? `Log solve for ${item.title}` : `Reschedule review for ${item.title}`}
      style={{
        top: pos.top,
        left: pos.left,
        opacity: pos.ready ? 1 : 0,
      }}
    >
      <div className="lc-review-pop-head">
        <div>
          <strong>{mode === "solve" ? "How did it feel?" : "Schedule revisit"}</strong>
          <small title={item.title}>{item.title}</small>
        </div>
        <button type="button" className="lc-review-close" onClick={onClose} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="lc-review-grid">
        {REVIEW_CONFIDENCE_OPTIONS.map((opt) => {
          const days = resolved[opt.key];
          const due = addLocalDays(now, days);
          const isDefault = days === problemDefault;
          return (
            <button
              key={opt.id}
              type="button"
              className={`lc-review-option lc-tone-${opt.id}${isDefault ? " is-default" : ""}`}
              title={opt.hint}
              onClick={() => submitDays(days, opt.id)}
            >
              <span className="lc-review-opt-label">{opt.label}</span>
              <span className="lc-review-opt-meta">
                <strong>{days}d</strong>
                <small>{shortDate(due)}</small>
              </span>
            </button>
          );
        })}
      </div>

      {hasProblemOverride && (
        <button
          type="button"
          className="lc-review-problem-default"
          onClick={() => submitDays(problemDefault)}
        >
          <Check size={13} />
          <span>
            Problem default: <strong>{problemDefault} {problemDefault === 1 ? "day" : "days"}</strong>
          </span>
          <small>{shortDate(addLocalDays(now, problemDefault))}</small>
        </button>
      )}

      <div className="lc-review-custom">
        {!showDatePicker ? (
          <form
            className="lc-review-custom-row"
            onSubmit={(event) => {
              event.preventDefault();
              if (parsedCustom) submitDays(parsedCustom);
            }}
          >
            <label className="lc-review-days-input">
              <span>In</span>
              <input
                type="number"
                min={1}
                max={MAX_REVIEW_DAYS}
                inputMode="numeric"
                value={customDays}
                aria-label="Custom revisit interval in days"
                onChange={(event) => setCustomDays(event.target.value)}
              />
              <span>{parsedCustom === 1 ? "day" : "days"}</span>
            </label>
            <button
              type="submit"
              className="lc-review-apply"
              disabled={!parsedCustom}
            >
              {mode === "solve" ? "Log" : "Set"}
            </button>
            <button
              type="button"
              className="lc-review-date-toggle"
              aria-label="Pick an exact date"
              title="Pick an exact date"
              onClick={() => setShowDatePicker(true)}
            >
              <Calendar size={14} />
            </button>
          </form>
        ) : (
          <form
            className="lc-review-custom-row"
            onSubmit={(event) => {
              event.preventDefault();
              submitDate();
            }}
          >
            <input
              type="date"
              className="lc-review-exact-date"
              aria-label="Exact revisit date"
              value={exactDate}
              onChange={(event) => setExactDate(event.target.value)}
            />
            <button type="submit" className="lc-review-apply" disabled={!exactDate}>
              {mode === "solve" ? "Log" : "Set"}
            </button>
            <button
              type="button"
              className="lc-review-date-toggle"
              aria-label="Use days instead"
              title="Use days instead"
              onClick={() => setShowDatePicker(false)}
            >
              <RotateCcw size={13} />
            </button>
          </form>
        )}
      </div>

      <div className="lc-review-pop-foot">
        {mode === "solve" && !showDatePicker ? (
          <label className="lc-review-remember">
            <input
              type="checkbox"
              checked={rememberForProblem}
              onChange={(event) => setRememberForProblem(event.target.checked)}
            />
            <span>Save as default for this problem</span>
          </label>
        ) : (
          <span className="lc-review-foot-spacer" />
        )}
        <button
          type="button"
          className="lc-review-customize-btn"
          onClick={() => {
            onClose();
            onCustomizePresets();
          }}
        >
          <SlidersHorizontal size={12} />
          Presets
        </button>
      </div>
    </div>
  );

  return createPortal(popover, document.body);
}

interface ReviewSettingsDialogProps {
  settings?: ReviewSettings;
  onSave: (settings: ReviewSettings) => void;
  onClose: () => void;
}

export function ReviewSettingsDialog({ settings, onSave, onClose }: ReviewSettingsDialogProps) {
  const initial = effectiveReviewSettings({ reviewSettings: settings });
  const [againDays, setAgainDays] = useState(String(initial.againDays));
  const [hardDays, setHardDays] = useState(String(initial.hardDays));
  const [goodDays, setGoodDays] = useState(String(initial.goodDays));
  const [easyDays, setEasyDays] = useState(String(initial.easyDays));
  const [diffEasy, setDiffEasy] = useState(initial.byDifficulty?.Easy ? String(initial.byDifficulty.Easy) : "");
  const [diffMedium, setDiffMedium] = useState(initial.byDifficulty?.Medium ? String(initial.byDifficulty.Medium) : "");
  const [diffHard, setDiffHard] = useState(initial.byDifficulty?.Hard ? String(initial.byDifficulty.Hard) : "");

  const resetDefaults = () => {
    setAgainDays(String(DEFAULT_REVIEW_SETTINGS.againDays));
    setHardDays(String(DEFAULT_REVIEW_SETTINGS.hardDays));
    setGoodDays(String(DEFAULT_REVIEW_SETTINGS.goodDays));
    setEasyDays(String(DEFAULT_REVIEW_SETTINGS.easyDays));
    setDiffEasy("");
    setDiffMedium("");
    setDiffHard("");
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const byDifficulty: NonNullable<ReviewSettings["byDifficulty"]> = {};
    const e = clampReviewDays(diffEasy);
    const m = clampReviewDays(diffMedium);
    const h = clampReviewDays(diffHard);
    if (e) byDifficulty.Easy = e;
    if (m) byDifficulty.Medium = m;
    if (h) byDifficulty.Hard = h;

    onSave({
      againDays: clampReviewDays(againDays, DEFAULT_REVIEW_SETTINGS.againDays)!,
      hardDays: clampReviewDays(hardDays, DEFAULT_REVIEW_SETTINGS.hardDays)!,
      goodDays: clampReviewDays(goodDays, DEFAULT_REVIEW_SETTINGS.goodDays)!,
      easyDays: clampReviewDays(easyDays, DEFAULT_REVIEW_SETTINGS.easyDays)!,
      ...(Object.keys(byDifficulty).length ? { byDifficulty } : {}),
    });
    onClose();
  };

  return (
    <DialogBackdrop label="Revisit schedule settings" onClose={onClose} className="ws-overlay">
      <div className="ws-dialog lc-review-dialog">
        <div className="ws-dialog-heading">
          <div>
            <h2>Revisit schedule</h2>
            <p>Customize how many days until a problem comes back, by how it felt or by difficulty.</p>
          </div>
          <button type="button" className="ws-icon-button" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="ws-form" onSubmit={handleSubmit}>
          <div className="lc-settings-group">
            <div className="lc-settings-group-head">
              <h3>Feel presets</h3>
              <small>Shown when you click Log solve</small>
            </div>
            <div className="lc-settings-grid">
              {[
                { label: "Struggled", hint: "Couldn't solve cleanly", value: againDays, set: setAgainDays },
                { label: "Needed help", hint: "Used hint or editorial", value: hardDays, set: setHardDays },
                { label: "Solid", hint: "Default interval", value: goodDays, set: setGoodDays },
                { label: "Confident", hint: "Fast & effortless", value: easyDays, set: setEasyDays },
              ].map((entry) => (
                <label key={entry.label} className="lc-setting-field">
                  <span>{entry.label}</span>
                  <small>{entry.hint}</small>
                  <div className="lc-setting-input-wrap">
                    <input
                      type="number"
                      min={1}
                      max={MAX_REVIEW_DAYS}
                      required
                      value={entry.value}
                      onChange={(event) => entry.set(event.target.value)}
                    />
                    <span>days</span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="lc-settings-group">
            <div className="lc-settings-group-head">
              <h3>Defaults by difficulty</h3>
              <small>Optional — leave blank to use your Solid preset ({clampReviewDays(goodDays, 7)}d)</small>
            </div>
            <div className="lc-settings-grid is-three">
              {[
                { label: "Easy", value: diffEasy, set: setDiffEasy },
                { label: "Medium", value: diffMedium, set: setDiffMedium },
                { label: "Hard", value: diffHard, set: setDiffHard },
              ].map((entry) => (
                <label key={entry.label} className="lc-setting-field">
                  <span>{entry.label}</span>
                  <div className="lc-setting-input-wrap">
                    <input
                      type="number"
                      min={1}
                      max={MAX_REVIEW_DAYS}
                      placeholder={String(clampReviewDays(goodDays, 7))}
                      value={entry.value}
                      onChange={(event) => entry.set(event.target.value)}
                    />
                    <span>days</span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="ws-dialog-actions lc-dialog-actions">
            <button type="button" className="ws-text-button" onClick={resetDefaults}>
              <RotateCcw size={13} />
              Reset defaults
            </button>
            <div className="lc-dialog-actions-end">
              <button type="button" className="ws-button ws-secondary" onClick={onClose}>Cancel</button>
              <button type="submit" className="ws-button ws-primary">Save schedule</button>
            </div>
          </div>
        </form>
      </div>
    </DialogBackdrop>
  );
}
