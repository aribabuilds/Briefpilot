# ADR-0012: Reviewer decisions and the review log

- **Status:** Accepted
- **Milestone:** post-M30 (reviewer demo)
- **Date:** 2026-12-15

## Context

A client asked how a reviewer checks the source of an extracted value and what
happens when the system is unsure. BriefPilot already marked uncertainty: a value
it cannot trace to the scan is capped at 0.4 confidence, and a value that fails a
deterministic validator is capped at 0.2 and flagged (ADR-0005). But until now
nothing stopped an uncertain value from flowing straight into the action
checklist, and there was no record of what a person decided about it.

The OCR, extraction, source-span linking and validator rules stay exactly as they
are. This decision is only about what a person does with their output.

## Decision

1. **Each extracted value gets a status derived from data the pipeline already
   returns:** Traced (has a source span, confidence 0.8 or more), Check (has a span,
   lower confidence), Unverified (no source span) or Flagged (a validator failed).
   The status is computed in the frontend (`src/lib/review.ts`); no confidence or
   cap changes.
2. **A reviewer acts on a value with one of four actions:** confirm it ("Matches
   the scan"), correct it (a new value plus a note on what the page shows), ask the
   sender (a note on what needs confirming), or undo the decision currently in
   force. Correcting and asking the sender require a note, because a decision
   without a reason is not reviewable later.
3. **Nothing becomes a task until every uncertain value has a decision.** "Add to
   my tasks" stays disabled, with the number of values still waiting next to it.
   If any value was sent back to the sender, the task shows "Waiting for sender"
   instead of a due date, because the date itself is in doubt. Adding a task never
   ticks its checkbox: the box means "done".
4. **Every decision is appended to a review log on the job and never edited.** An
   undo is a new entry that points at the one it cancels. The log is served with
   the job (`review_decisions`) and can be downloaded as JSON from the results page.
5. **The original value and confidence are copied server-side** from the
   extraction when the decision is recorded. The request schema rejects unknown
   keys, so a client that tries to send its own `original_value` gets a 422.
6. **Decisions are document data.** They live on the `Job`, so one-click delete
   and the 24h purge (ADR-0009) remove them together with the document. Only the
   field name and action are logged; notes and values never reach the logs.
7. **API:** `POST /api/v1/jobs/{id}/review` takes one decision and returns the
   whole job. 404 for an unknown job, 409 when the job has nothing to review or the
   value already has a decision in force, 422 for a request that is wrong for its
   action. It sits behind the same per-IP rate limit as upload and delete
   (ADR-0010).
8. **The check and the append are atomic.** `JobRepository.modify` runs the review
   rules and the write under one lock, and writes nothing if the job is gone, so a
   review that arrives after a delete cannot bring the job back.

## Alternatives considered

- **Let uncertain values flow into tasks with a warning.** Rejected. A warning is
  easy to miss, and a task with a wrong due date is the exact harm the client was
  worried about. Blocking is the honest version of "a person must look at this".
- **Rewrite the extraction when a reviewer corrects a value.** Rejected. The log
  would then lose what the system actually produced, and the eval suite compares
  extraction output. The correction is applied on top, in the checklist only.
- **Let the client send the original value with the decision.** Rejected. It
  would be simpler, but the log is evidence of what the system said; that must not
  depend on what the client claims.
- **Delete or edit log entries on undo.** Rejected. Then the log could not show
  that someone changed their mind, which is part of what a reviewer is
  accountable for.
- **Keep the log after the document is deleted.** Rejected. The log contains the
  letter's values and the reviewer's notes, so keeping it would break the privacy
  promise that delete removes everything.

## Consequences

- A reviewer can show, per value, what the system said, how sure it was, what they
  decided and why.
- Uncertain values cost a click each before tasks can be added. For a letter where
  every value is traced, nothing changes.
- The status rules exist in the frontend (`review.ts`) and the "decision in force"
  rule exists in both the frontend and the backend (`services/review.py`). They
  must change together; tests on both sides pin them.
- Decisions are in memory like the rest of the job (ADR-0001), so a backend
  restart clears them along with the document.

## Revisit when

- Accounts exist and a decision needs to record who made it.
- A paid OCR provider or a new linker changes which values come back traced, which
  would change how many values a reviewer has to handle.
