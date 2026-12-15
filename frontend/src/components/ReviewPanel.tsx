"use client";

import { useState } from "react";

import { StatusChip } from "@/components/ExtractionSummary";
import {
  FIELD_LABELS,
  fieldStatus,
  formatValue,
  isDateField,
  NOTE_MAX_LENGTH,
  statusReason,
} from "@/lib/review";
import type { ExtractedField, ReviewDecision, ReviewField } from "@/types/job";

// What the reviewer asks to record. The page turns this into a log entry;
// the original value and confidence are never part of it, they come from
// the system's own extraction.
export type ReviewRequest =
  | { field: ReviewField; action: "confirmed" }
  | { field: ReviewField; action: "corrected"; final_value: string; note: string }
  | { field: ReviewField; action: "asked_sender"; note: string }
  | { field: ReviewField; action: "undone"; undoes: string };

interface ReviewPanelProps {
  fieldKey: ReviewField;
  field: ExtractedField<unknown>;
  decision: ReviewDecision | null;
  busy?: boolean;
  error?: string | null;
  // Resolves true once the decision is saved. On false the form keeps what
  // the reviewer typed, so a failed save never loses their note.
  onDecide: (request: ReviewRequest) => Promise<boolean>;
}

type Mode = "idle" | "correct" | "ask";

const inputClass =
  "w-full rounded-md border border-neutral-300 bg-white px-2 py-1.5 text-sm text-neutral-900 focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100";

export function ReviewPanel({
  fieldKey,
  field,
  decision,
  busy,
  error,
  onDecide,
}: ReviewPanelProps) {
  const [mode, setMode] = useState<Mode>("idle");
  const [correctedValue, setCorrectedValue] = useState("");
  const [note, setNote] = useState("");
  const status = fieldStatus(field);

  function reset() {
    setMode("idle");
    setCorrectedValue("");
    setNote("");
  }

  async function submit(request: ReviewRequest) {
    if (await onDecide(request)) reset();
  }

  const trimmedNote = note.trim();

  return (
    <aside
      aria-label="Review this value"
      className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-950"
    >
      <div className="flex flex-col gap-1">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{FIELD_LABELS[fieldKey]}</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-neutral-900 dark:text-neutral-50">
            {formatValue(field.value)}
          </span>
          <StatusChip status={status} />
        </div>
        <p className="text-xs text-neutral-600 dark:text-neutral-300">{statusReason(field)}</p>
      </div>

      {decision ? (
        <div className="flex flex-col gap-2 rounded-lg bg-blue-50 p-3 text-xs text-blue-900 dark:bg-blue-950 dark:text-blue-200">
          <p className="font-medium">
            {decision.action === "confirmed"
              ? "Confirmed by reviewer"
              : decision.action === "corrected"
                ? `Corrected by reviewer to ${decision.final_value}`
                : "Waiting for sender"}
          </p>
          {decision.note && <p>Note: {decision.note}</p>}
          <button
            type="button"
            disabled={busy}
            onClick={() => submit({ field: fieldKey, action: "undone", undoes: decision.id })}
            className="self-start text-xs font-medium text-blue-700 underline underline-offset-2 disabled:opacity-50 dark:text-blue-300"
          >
            Undo this decision
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {status === "traced" && (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Optional. This value does not need a person.
            </p>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => submit({ field: fieldKey, action: "confirmed" })}
            className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            Matches the scan
          </button>

          {mode === "correct" ? (
            <form
              className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"
              onSubmit={(event) => {
                event.preventDefault();
                if (!correctedValue.trim() || !trimmedNote) return;
                submit({
                  field: fieldKey,
                  action: "corrected",
                  final_value: correctedValue.trim(),
                  note: trimmedNote,
                });
              }}
            >
              <label className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
                Correct value
                <input
                  type={isDateField(fieldKey) ? "date" : "text"}
                  value={correctedValue}
                  onChange={(event) => setCorrectedValue(event.target.value)}
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
                What did you see on the page?
                <textarea
                  value={note}
                  maxLength={NOTE_MAX_LENGTH}
                  rows={2}
                  onChange={(event) => setNote(event.target.value)}
                  className={inputClass}
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy || !correctedValue.trim() || !trimmedNote}
                  className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
                >
                  Save correction
                </button>
                <button
                  type="button"
                  onClick={reset}
                  className="text-xs text-neutral-500 underline-offset-2 hover:underline"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                reset();
                setMode("correct");
              }}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"
            >
              Correct it
            </button>
          )}

          {mode === "ask" ? (
            <form
              className="flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"
              onSubmit={(event) => {
                event.preventDefault();
                if (!trimmedNote) return;
                submit({ field: fieldKey, action: "asked_sender", note: trimmedNote });
              }}
            >
              <label className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
                What do you need the sender to confirm?
                <textarea
                  value={note}
                  maxLength={NOTE_MAX_LENGTH}
                  rows={2}
                  onChange={(event) => setNote(event.target.value)}
                  className={inputClass}
                />
              </label>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy || !trimmedNote}
                  className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
                >
                  Save and ask the sender
                </button>
                <button
                  type="button"
                  onClick={reset}
                  className="text-xs text-neutral-500 underline-offset-2 hover:underline"
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                reset();
                setMode("ask");
              }}
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"
            >
              Can&apos;t tell, ask the sender
            </button>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </aside>
  );
}
