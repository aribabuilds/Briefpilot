import { ACTION_LABELS, FIELD_LABELS, formatValue } from "@/lib/review";
import type { ReviewDecision } from "@/types/job";

interface ReviewLogProps {
  jobId: string;
  decisions: readonly ReviewDecision[];
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

// Every reviewer decision, newest first. Append-only: an undo shows up as
// its own row, the row it undoes stays visible.
export function ReviewLog({ jobId, decisions }: ReviewLogProps) {
  const rows = [...decisions].sort((a, b) => b.created_at.localeCompare(a.created_at));

  function download() {
    const blob = new Blob(
      [JSON.stringify({ job_id: jobId, review_decisions: decisions }, null, 2)],
      {
        type: "application/json",
      },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `review-log-${jobId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <details className="group rounded-xl border border-neutral-200 dark:border-neutral-800">
      <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-semibold text-neutral-900 dark:text-neutral-50">
        Review log{" "}
        <span className="font-normal text-neutral-500 dark:text-neutral-400">
          ({rows.length} {rows.length === 1 ? "entry" : "entries"})
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-neutral-200 px-4 py-3 dark:border-neutral-800">
        {rows.length === 0 ? (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">No decisions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-neutral-700 dark:text-neutral-300">
              <thead className="text-neutral-500 dark:text-neutral-400">
                <tr>
                  <th className="py-1 pr-3 font-medium">Time</th>
                  <th className="py-1 pr-3 font-medium">Field</th>
                  <th className="py-1 pr-3 font-medium">System value</th>
                  <th className="py-1 pr-3 font-medium">System confidence</th>
                  <th className="py-1 pr-3 font-medium">Decision</th>
                  <th className="py-1 pr-3 font-medium">Final value</th>
                  <th className="py-1 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
                {rows.map((decision) => (
                  <tr key={decision.id} data-testid="review-log-row">
                    <td className="py-1.5 pr-3 tabular-nums">{formatTime(decision.created_at)}</td>
                    <td className="py-1.5 pr-3">{FIELD_LABELS[decision.field]}</td>
                    <td className="py-1.5 pr-3">{formatValue(decision.original_value)}</td>
                    <td className="py-1.5 pr-3 tabular-nums">
                      {Math.round(decision.original_confidence * 100)}%
                    </td>
                    <td className="py-1.5 pr-3">{ACTION_LABELS[decision.action]}</td>
                    <td className="py-1.5 pr-3">{decision.final_value ?? ""}</td>
                    <td className="py-1.5">{decision.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={download}
            className="self-start rounded-md border border-neutral-300 px-3 py-1 text-xs font-medium text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-900"
          >
            Download log (JSON)
          </button>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            This log is deleted together with the document.
          </p>
        </div>
      </div>
    </details>
  );
}
