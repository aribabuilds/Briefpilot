import { GlossaryText } from "@/components/GlossaryText";
import type { ActionItem } from "@/lib/checklist";

interface ActionChecklistProps {
  items: ActionItem[];
  // Review mode gate. When gateReason is non-null, "Add to my tasks" stays
  // disabled and the reason is shown next to it: nothing becomes a task
  // while a value still needs a person.
  gateReason?: string | null;
  // True once any value is "asked_sender": tasks get "Waiting for sender"
  // instead of a due date, because the date itself is in doubt.
  waitingForSender?: boolean;
  tasksAdded?: boolean;
  onAddTasks?: () => void;
  // Shown when the reviewer corrected the deadline the checklist uses.
  deadlineNote?: string | null;
}

export function ActionChecklist({
  items,
  gateReason = null,
  waitingForSender = false,
  tasksAdded = false,
  onAddTasks,
  deadlineNote = null,
}: ActionChecklistProps) {
  if (items.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-50">What to do</h2>
      {deadlineNote && <p className="text-xs text-blue-700 dark:text-blue-300">{deadlineNote}</p>}
      <ul className="flex flex-col gap-2">
        {items.map((item, index) => (
          <li
            key={index}
            className="flex items-start gap-2 rounded-lg border border-neutral-200 px-3 py-2 dark:border-neutral-800"
          >
            <span
              className={`mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border text-[10px] ${
                tasksAdded
                  ? "border-emerald-500 bg-emerald-500 text-white"
                  : "border-neutral-300 dark:border-neutral-700"
              }`}
              aria-hidden="true"
            >
              {tasksAdded ? "✓" : ""}
            </span>
            <div className="flex flex-1 flex-col gap-0.5">
              <span className="text-sm text-neutral-800 dark:text-neutral-200">
                <GlossaryText text={item.action} />
              </span>
              {tasksAdded && waitingForSender ? (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Waiting for sender
                </span>
              ) : (
                item.deadline && (
                  <span
                    className={
                      item.urgent
                        ? "text-xs font-medium text-red-600 dark:text-red-400"
                        : "text-xs text-neutral-500 dark:text-neutral-500"
                    }
                  >
                    {item.urgent ? "⚠ Urgent — " : ""}Due {item.deadline}
                  </span>
                )
              )}
            </div>
          </li>
        ))}
      </ul>
      {onAddTasks && (
        <div className="flex flex-wrap items-center gap-3">
          {tasksAdded ? (
            <p role="status" className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Added to your tasks.
            </p>
          ) : (
            <>
              <button
                type="button"
                disabled={gateReason !== null}
                onClick={onAddTasks}
                className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
              >
                Add to my tasks
              </button>
              {gateReason && (
                <span className="text-xs text-neutral-500 dark:text-neutral-400">{gateReason}</span>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
