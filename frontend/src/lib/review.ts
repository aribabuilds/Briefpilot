// Review mode: pure functions that turn an extraction plus the reviewer's
// append-only decision log into what the screen shows. No React, no fetch,
// so every rule here is unit-testable on its own.
//
// Statuses are DERIVED from data the pipeline already produces (confidence,
// source_span, validation_issues). Nothing here changes a confidence value or
// re-runs a check: the review layer sits on top of the system's real output.
import type { ExtractedField, LetterExtraction, ReviewDecision, ReviewField } from "@/types/job";

export type ReviewStatus = "traced" | "check" | "unverified" | "flagged";

// Same 0.8 boundary as confidence.ts's "high" tier, on purpose: "Traced"
// means exactly "high confidence and found on the scan".
const TRACED_MIN_CONFIDENCE = 0.8;

export const REVIEW_FIELDS: ReviewField[] = [
  "sender",
  "letter_date",
  "deadline",
  "amount",
  "legal_references",
  "required_actions",
];

export const FIELD_LABELS: Record<ReviewField, string> = {
  sender: "Sender",
  letter_date: "Letter date",
  deadline: "Deadline",
  amount: "Amount",
  legal_references: "Legal references",
  required_actions: "Required actions",
};

export function hasValue(field: ExtractedField<unknown>): boolean {
  if (field.value === null) return false;
  return !Array.isArray(field.value) || field.value.length > 0;
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

// Precedence from the brief: Flagged wins over Unverified, which wins over Check.
export function fieldStatus(field: ExtractedField<unknown>): ReviewStatus {
  if (field.validation_issues.length > 0) return "flagged";
  if (field.source_span === null) return "unverified";
  if (field.confidence < TRACED_MIN_CONFIDENCE) return "check";
  return "traced";
}

export const STATUS_LABELS: Record<ReviewStatus, string> = {
  traced: "Traced",
  check: "Check",
  unverified: "Unverified",
  flagged: "Flagged",
};

// Mirrors the codes appended by backend/app/services/validators.py.
const ISSUE_REASONS: Record<string, string> = {
  deadline_before_letter_date: "The deadline is before the letter's own date.",
  negative_amount: "The amount is below zero.",
  unrecognized_legal_reference: "This legal reference is not on the list of known laws.",
};

export function statusReason(field: ExtractedField<unknown>): string {
  switch (fieldStatus(field)) {
    case "traced":
      return "Found on the scan. Highlighted on the left.";
    case "check":
      return "Found on the scan, but the system is less sure. Please compare.";
    case "unverified":
      return "This value could not be found on the page. Check the original before using it.";
    case "flagged":
      return field.validation_issues.map((issue) => ISSUE_REASONS[issue] ?? issue).join(" ");
  }
}

// The decision currently in force for each field. Walks the log in time
// order: an "undone" entry cancels the decision it points at, and the latest
// surviving decision for a field wins. The log itself is never rewritten.
export function currentDecisions(
  decisions: readonly ReviewDecision[],
): Partial<Record<ReviewField, ReviewDecision>> {
  const ordered = [...decisions].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const undone = new Set(ordered.filter((d) => d.action === "undone").map((d) => d.undoes));
  const current: Partial<Record<ReviewField, ReviewDecision>> = {};
  for (const decision of ordered) {
    if (decision.action === "undone" || undone.has(decision.id)) continue;
    current[decision.field] = decision;
  }
  return current;
}

export interface ReviewRow {
  field: ReviewField;
  status: ReviewStatus;
  decision: ReviewDecision | null;
  needsPerson: boolean;
}

export function reviewRows(
  extraction: LetterExtraction,
  decisions: readonly ReviewDecision[],
): ReviewRow[] {
  const current = currentDecisions(decisions);
  return REVIEW_FIELDS.filter((key) => hasValue(extraction[key])).map((key) => {
    const status = fieldStatus(extraction[key]);
    const decision = current[key] ?? null;
    return { field: key, status, decision, needsPerson: status !== "traced" && decision === null };
  });
}

export interface ReviewSummary {
  found: number;
  traced: number;
  uncertain: number; // values that were not "traced" when the system finished
  remaining: number; // uncertain values with no decision in force yet
  escalated: number; // values currently "asked_sender"
}

export function reviewSummary(rows: readonly ReviewRow[]): ReviewSummary {
  return {
    found: rows.length,
    traced: rows.filter((r) => r.status === "traced").length,
    uncertain: rows.filter((r) => r.status !== "traced").length,
    remaining: rows.filter((r) => r.needsPerson).length,
    escalated: rows.filter((r) => r.decision?.action === "asked_sender").length,
  };
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function reviewBarText(summary: ReviewSummary): string {
  const head = `${plural(summary.found, "value", "values")} found. ${summary.traced} traced to the scan.`;
  if (summary.remaining === 0) return `${head} Review complete.`;
  if (summary.remaining === summary.uncertain) {
    return `${head} ${summary.remaining} ${summary.remaining === 1 ? "needs" : "need"} a person.`;
  }
  return `${head} ${summary.remaining} still ${summary.remaining === 1 ? "needs" : "need"} a person.`;
}

export function taskGateReason(summary: ReviewSummary): string | null {
  if (summary.remaining === 0) return null;
  return `${plural(summary.remaining, "value", "values")} still ${
    summary.remaining === 1 ? "needs" : "need"
  } a person.`;
}

// The extraction as the reviewer left it: corrected values replace the
// system's, everything else is untouched. Used only for what happens NEXT
// (the checklist and its deadline), never written back over the original,
// so the system's own output stays visible and auditable.
export function reviewedExtraction(
  extraction: LetterExtraction,
  decisions: readonly ReviewDecision[],
): LetterExtraction {
  const current = currentDecisions(decisions);
  const result: Record<ReviewField, ExtractedField<unknown>> = { ...extraction };
  for (const key of REVIEW_FIELDS) {
    const decision = current[key];
    if (decision?.action !== "corrected" || decision.final_value === null) continue;
    const isList = key === "legal_references" || key === "required_actions";
    const value = isList ? [decision.final_value] : decision.final_value;
    result[key] = { ...extraction[key], value };
  }
  // Safe: list fields only ever receive string[], scalar fields string.
  return result as unknown as LetterExtraction;
}

export function isDateField(field: ReviewField): boolean {
  return field === "letter_date" || field === "deadline";
}

export const NOTE_MAX_LENGTH = 300;

export const ACTION_LABELS: Record<ReviewDecision["action"], string> = {
  confirmed: "confirmed",
  corrected: "corrected",
  asked_sender: "asked sender",
  undone: "undone",
};

// How "What to do" may show the deadline. A Flagged or Unverified deadline
// with no decision is not shown as a due date at all: a date the system
// doubts must not read as a commitment until a person has looked at it.
export type DueDateState = "as_extracted" | "needs_person" | "corrected" | "waiting_for_sender";

export function deadlineDueState(
  extraction: LetterExtraction,
  decisions: ReviewDecision[],
): DueDateState {
  const decision = currentDecisions(decisions).deadline;
  if (decision?.action === "confirmed") return "as_extracted";
  if (decision?.action === "corrected") return "corrected";
  if (decision?.action === "asked_sender") return "waiting_for_sender";
  const field = extraction.deadline;
  if (!hasValue(field)) return "as_extracted";
  const status = fieldStatus(field);
  return status === "flagged" || status === "unverified" ? "needs_person" : "as_extracted";
}
