"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ActionChecklist } from "@/components/ActionChecklist";
import { DeleteButton } from "@/components/DeleteButton";
import { Disclaimer } from "@/components/Disclaimer";
import { DocumentViewer } from "@/components/DocumentViewer";
import { ExplanationCard } from "@/components/ExplanationCard";
import { ExtractionSummary } from "@/components/ExtractionSummary";
import { RetakePrompt } from "@/components/RetakePrompt";
import { ReviewLog } from "@/components/ReviewLog";
import { ReviewPanel, type ReviewRequest } from "@/components/ReviewPanel";
import { SummaryCard } from "@/components/SummaryCard";
import { buildChecklist } from "@/lib/checklist";
import { formatDocumentType } from "@/lib/documentType";
import {
  currentDecisions,
  reviewBarText,
  reviewedExtraction,
  reviewRows,
  reviewSummary,
  taskGateReason,
} from "@/lib/review";
import { getJob, reviewJob } from "@/services/api";
import type { Job, ReviewDecision, ReviewField } from "@/types/job";

// Recording label for demos on fictional letters. Off unless the build sets
// NEXT_PUBLIC_DEMO_LABEL=1 (Next.js inlines it at build time).
const SHOW_DEMO_LABEL = process.env.NEXT_PUBLIC_DEMO_LABEL === "1";

const POLL_INTERVAL_MS = 1200;

type ViewState =
  | { kind: "loading" }
  | { kind: "processing"; job: Job }
  | { kind: "done"; job: Job }
  | { kind: "low_quality"; job: Job }
  | { kind: "failed"; job: Job }
  | { kind: "error"; message: string };

export default function ResultPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [state, setState] = useState<ViewState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;

    async function poll() {
      try {
        const job = await getJob(id);
        if (cancelled) return;

        if (job.status === "done") {
          setState({ kind: "done", job });
          return; // terminal
        }
        if (job.status === "low_quality") {
          setState({ kind: "low_quality", job });
          return; // terminal — OCR ran, but the output isn't reliable enough to show
        }
        if (job.status === "failed") {
          setState({ kind: "failed", job });
          return; // terminal
        }
        setState({ kind: "processing", job });
        timer = setTimeout(poll, POLL_INTERVAL_MS);
      } catch (err) {
        if (cancelled) return;
        setState({
          kind: "error",
          message: err instanceof Error ? err.message : "Something went wrong.",
        });
      }
    }

    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id]);

  const hasJob = state.kind !== "loading" && state.kind !== "error";

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-white px-6 py-16 dark:bg-neutral-950">
      <div className="w-full max-w-2xl lg:max-w-7xl">
        {SHOW_DEMO_LABEL && (
          <p
            data-testid="demo-label"
            className="mb-3 inline-block rounded-full border border-neutral-200 px-2.5 py-0.5 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
          >
            Demo · fictional data
          </p>
        )}
        {renderState(state)}
      </div>
      {hasJob && <DeleteButton jobId={id} />}
      <div className="flex flex-col items-center gap-1">
        <Link
          href="/"
          className="text-sm text-neutral-500 underline-offset-4 hover:underline dark:text-neutral-400"
        >
          ← Upload another letter
        </Link>
        <Link
          href="/privacy"
          className="text-xs text-neutral-400 underline-offset-4 hover:underline dark:text-neutral-600"
        >
          What happens to your data
        </Link>
      </div>
    </main>
  );
}

function renderState(state: ViewState) {
  switch (state.kind) {
    case "loading":
    case "processing":
      return (
        <div className="flex flex-col items-center gap-3 text-center" role="status">
          <div
            className="h-8 w-8 animate-spin rounded-full border-2 border-neutral-300 border-t-neutral-900 dark:border-neutral-700 dark:border-t-neutral-100"
            aria-hidden
          />
          <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Reading your letter…
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-500">
            This usually takes a few seconds.
          </p>
        </div>
      );
    case "done":
      return <DoneView job={state.job} />;
    case "low_quality":
      // Deliberately does not render state.job.result.text: the quality gate
      // exists precisely to withhold OCR output that's too unreliable to show.
      return (
        <RetakePrompt
          meanConfidence={state.job.result?.mean_confidence ?? 0}
          wordCount={state.job.result?.word_count ?? 0}
        />
      );
    case "failed":
      return (
        <div role="alert" className="flex flex-col gap-2 text-center">
          <p className="text-sm font-medium text-red-600 dark:text-red-400">
            We couldn&apos;t read this document.
          </p>
          <p className="text-xs text-neutral-500 dark:text-neutral-500">
            {state.job.error ?? "Processing failed. Please try a different file."}
          </p>
        </div>
      );
    case "error":
      return (
        <div role="alert" className="flex flex-col gap-2 text-center">
          <p className="text-sm font-medium text-red-600 dark:text-red-400">{state.message}</p>
          <p className="text-xs text-neutral-500 dark:text-neutral-500">
            The job may have expired, or the backend may be unavailable.
          </p>
        </div>
      );
  }
}

// M19: selection state (which field is tapped) lives here, not in
// ExtractionSummary or DocumentViewer -- they're siblings that both need to
// react to the same selection, so it has to live in their nearest common
// parent. Split out of renderState's inline "done" case specifically so
// this component can hold that useState: renderState itself is a plain
// helper function, not a component React tracks across renders, so a hook
// inside it would violate the rules of hooks.
function DoneView({ job }: { job: Job }) {
  const [selectedKey, setSelectedKey] = useState<ReviewField | null>(null);
  const [decisions, setDecisions] = useState<ReviewDecision[]>(job.review_decisions);
  const [tasksAdded, setTasksAdded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const { result } = job;
  const extraction = result?.extraction ?? null;
  const selectedField = selectedKey && extraction ? extraction[selectedKey] : null;

  const rows = useMemo(
    () => (extraction ? reviewRows(extraction, decisions) : []),
    [extraction, decisions],
  );
  const summary = reviewSummary(rows);
  const current = currentDecisions(decisions);
  const reviewed = extraction ? reviewedExtraction(extraction, decisions) : null;
  const deadlineCorrected = current.deadline?.action === "corrected";

  // Each decision is saved by the backend, which copies the original value
  // and confidence from the extraction itself. The page shows the log the
  // server returns, never an optimistic copy of its own.
  const decide = useCallback(
    async (request: ReviewRequest): Promise<boolean> => {
      setSaving(true);
      setReviewError(null);
      try {
        const updated = await reviewJob(job.id, request);
        setDecisions(updated.review_decisions);
        return true;
      } catch (error) {
        setReviewError(
          error instanceof Error ? error.message : "Could not save the decision. Try again.",
        );
        return false;
      } finally {
        setSaving(false);
      }
    },
    [job.id],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold text-neutral-900 dark:text-neutral-50">
            Your letter
          </h1>
          {result?.doc_type && (
            <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
              {formatDocumentType(result.doc_type)}
              {result.doc_type_confidence !== null &&
                ` · ${Math.round(result.doc_type_confidence * 100)}%`}
            </span>
          )}
        </div>
        <p className="text-xs text-neutral-500 dark:text-neutral-500">
          {result?.filename} · {result?.page_count} page
          {result?.page_count === 1 ? "" : "s"} · {result?.word_count} words · avg confidence{" "}
          {result ? Math.round(result.mean_confidence * 100) : 0}%
        </p>
      </div>
      {extraction && <SummaryCard extraction={extraction} />}
      <Disclaimer />
      {result?.explanation && <ExplanationCard explanation={result.explanation} />}
      {reviewed && (
        <ActionChecklist
          items={buildChecklist(reviewed)}
          gateReason={taskGateReason(summary)}
          waitingForSender={summary.escalated > 0}
          tasksAdded={tasksAdded}
          onAddTasks={() => setTasksAdded(true)}
          deadlineNote={
            deadlineCorrected
              ? `Deadline updated by reviewer: ${current.deadline?.final_value}`
              : null
          }
        />
      )}
      {result && (
        // Review area: scan on the left, and on the right everything needed to
        // review a value (bar, field list, panel) in one sticky column, so a
        // reviewer can click a field, see its highlight and decide on one screen.
        <div
          data-testid="review-area"
          className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-6"
        >
          <div className="flex flex-col gap-4 lg:sticky lg:top-4 lg:order-2 lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
            {extraction && rows.length > 0 && (
              <p
                role="status"
                data-testid="review-bar"
                className={`rounded-lg px-3 py-2 text-sm font-medium ${
                  summary.remaining === 0
                    ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                    : "bg-neutral-100 text-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                }`}
              >
                {reviewBarText(summary)}
              </p>
            )}
            {extraction && (
              <ExtractionSummary
                extraction={extraction}
                selectedKey={selectedKey}
                onSelect={(key) => {
                  setReviewError(null);
                  setSelectedKey(key);
                }}
                decisions={decisions}
              />
            )}
            {selectedKey && extraction && (
              <ReviewPanel
                key={selectedKey}
                fieldKey={selectedKey}
                field={extraction[selectedKey]}
                decision={current[selectedKey] ?? null}
                busy={saving}
                error={reviewError}
                onDecide={decide}
              />
            )}
          </div>
          <div className="min-w-0 lg:order-1">
            <DocumentViewer
              jobId={job.id}
              pageCount={result.page_count}
              extraction={result.extraction}
              selectedField={selectedField}
            />
          </div>
        </div>
      )}
      {extraction && rows.length > 0 && <ReviewLog jobId={job.id} decisions={decisions} />}
      <pre className="max-h-[50vh] overflow-auto whitespace-pre-wrap rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200">
        {result?.text || "(no text found)"}
      </pre>
      <p className="text-xs text-neutral-400 dark:text-neutral-600">
        This is the raw OCR text behind the explanation and fields above.
      </p>
    </div>
  );
}
