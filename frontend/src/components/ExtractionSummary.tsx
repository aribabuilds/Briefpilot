import { confidenceTier } from "@/lib/confidence";
import {
  FIELD_LABELS,
  formatValue,
  type ReviewRow,
  type ReviewStatus,
  reviewRows,
  STATUS_LABELS,
  statusReason,
} from "@/lib/review";
import type { LetterExtraction, ReviewDecision, ReviewField } from "@/types/job";

interface ExtractionSummaryProps {
  extraction: LetterExtraction;
  // M19: which field is currently highlighted in DocumentViewer, and the
  // callback to change it. Optional so ExtractionSummary still works
  // standalone (e.g. in a future context with no viewer to link to).
  selectedKey?: ReviewField | null;
  onSelect?: (key: ReviewField) => void;
  // Review mode: the reviewer's append-only decision log. Statuses are
  // derived from the extraction itself; decisions only add an outcome line.
  decisions?: readonly ReviewDecision[];
}

const CHIP_CLASSES: Record<ReviewStatus, string> = {
  traced:
    "bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900",
  check:
    "bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900",
  unverified:
    "bg-orange-50 text-orange-700 ring-orange-200 dark:bg-orange-950 dark:text-orange-300 dark:ring-orange-900",
  flagged:
    "bg-red-50 text-red-700 ring-red-200 dark:bg-red-950 dark:text-red-300 dark:ring-red-900",
};

export function StatusChip({ status, title }: { status: ReviewStatus; title?: string }) {
  return (
    <span
      title={title}
      data-status={status}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${CHIP_CLASSES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}

function Outcome({ row }: { row: ReviewRow }) {
  const decision = row.decision;
  if (!decision) {
    return row.needsPerson ? (
      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Needs a person</span>
    ) : null;
  }
  const text =
    decision.action === "confirmed"
      ? "Confirmed by reviewer"
      : decision.action === "corrected"
        ? "Corrected by reviewer"
        : "Waiting for sender";
  return <span className="text-[11px] font-medium text-blue-700 dark:text-blue-300">{text}</span>;
}

export function ExtractionSummary({
  extraction,
  selectedKey,
  onSelect,
  decisions = [],
}: ExtractionSummaryProps) {
  const rows = reviewRows(extraction, decisions);

  if (rows.length === 0) {
    return (
      <p className="text-xs text-neutral-500 dark:text-neutral-500">
        No structured fields were confidently extracted from this letter yet.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">
        Extracted fields
      </h2>
      <div className="flex flex-col divide-y divide-neutral-100 dark:divide-neutral-800">
        {rows.map((row) => {
          const field = extraction[row.field];
          const tier = confidenceTier(field.confidence);
          const isSelected = selectedKey === row.field;
          const corrected = row.decision?.action === "corrected" ? row.decision : null;
          return (
            // Tapping a row (M19) scrolls DocumentViewer to the value and
            // highlights it, and opens the review panel for it.
            <button
              key={row.field}
              type="button"
              disabled={!onSelect}
              onClick={() => onSelect?.(row.field)}
              aria-pressed={isSelected}
              data-field={row.field}
              className={`flex items-start justify-between gap-4 py-1.5 text-left ${
                onSelect ? "cursor-pointer" : ""
              } ${isSelected ? "-mx-2 rounded-lg bg-blue-50 px-2 dark:bg-blue-950" : ""}`}
            >
              <span className="pt-0.5 text-xs text-neutral-500 dark:text-neutral-500">
                {FIELD_LABELS[row.field]}
              </span>
              <span className="flex flex-col items-end gap-0.5 text-right">
                <span className="flex flex-wrap items-baseline justify-end gap-2 text-sm text-neutral-800 dark:text-neutral-200">
                  {corrected ? (
                    <>
                      <span className="text-neutral-400 line-through dark:text-neutral-600">
                        {formatValue(field.value)}
                      </span>
                      <span>{corrected.final_value}</span>
                    </>
                  ) : (
                    <span>{formatValue(field.value)}</span>
                  )}
                  <span
                    className={
                      tier === "high"
                        ? "text-xs text-emerald-600 dark:text-emerald-400"
                        : tier === "medium"
                          ? "text-xs text-amber-600 dark:text-amber-400"
                          : "text-xs text-orange-600 dark:text-orange-400"
                    }
                    title="How sure the system is about this value"
                  >
                    {Math.round(field.confidence * 100)}%
                  </span>
                  <StatusChip status={row.status} title={statusReason(field)} />
                </span>
                <Outcome row={row} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
