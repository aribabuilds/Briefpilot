"""Review rules (ADR-0012): turns a reviewer's request into a log entry.

Pure functions over a Job, so every rule is unit-testable without HTTP or
storage. JobService runs apply_review inside the repository's atomic modify,
so a check and the append it guards can never interleave with another write.

This module never touches the extraction itself: values, confidences, source
spans and validation issues stay exactly as the pipeline produced them. The
review log sits beside them.
"""

from datetime import date, datetime
from decimal import Decimal, InvalidOperation

from app.schemas.job import Job, JobStatus
from app.schemas.review import ReviewAction, ReviewDecision, ReviewField, ReviewRequest

_DATE_FIELDS: frozenset[ReviewField] = frozenset({"letter_date", "deadline"})


class ReviewError(Exception):
    """Base for review failures. The message is shown to the user as is."""


class ReviewConflictError(ReviewError):
    """The request is well-formed but the job's state does not allow it (409)."""


class ReviewInvalidError(ReviewError):
    """The request itself is wrong for its action (422)."""


def current_decisions(decisions: list[ReviewDecision]) -> dict[str, ReviewDecision]:
    """The decision in force per field: the latest one not cancelled by an
    undo. apply_review only allows a new decision when none is in force and
    an undo only of the one in force, so per field the log alternates
    decision, undo, decision... and "latest, unless undone" is exact.
    Mirrors frontend/src/lib/review.ts::currentDecisions."""
    undone = {d.undoes for d in decisions if d.action is ReviewAction.UNDONE}
    latest: dict[str, ReviewDecision] = {}
    for decision in sorted(decisions, key=lambda d: d.created_at):
        if decision.action is not ReviewAction.UNDONE:
            latest[decision.field] = decision
    return {field: d for field, d in latest.items() if d.id not in undone}


def _blank(text: str | None) -> bool:
    return text is None or text.strip() == ""


def _clean(text: str | None) -> str | None:
    return None if _blank(text) else text.strip()  # type: ignore[union-attr]


def _check_corrected_value(field: ReviewField, value: str) -> str:
    if field in _DATE_FIELDS:
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError as exc:
            raise ReviewInvalidError("Enter the corrected date as YYYY-MM-DD.") from exc
    if field == "amount":
        try:
            amount = Decimal(value.replace(",", "."))
        except InvalidOperation as exc:
            raise ReviewInvalidError("Enter the corrected amount as a number.") from exc
        if not amount.is_finite():
            raise ReviewInvalidError("Enter the corrected amount as a number.")
        return str(amount)
    return value


def _display(value: str | list[str] | None) -> str | None:
    if isinstance(value, list):
        return "; ".join(value)
    return value


def apply_review(job: Job, request: ReviewRequest, *, decision_id: str, now: datetime) -> Job:
    """Returns the job with one new decision appended, or raises ReviewError.
    Never mutates the job passed in."""
    if job.status is not JobStatus.DONE or job.result is None or job.result.extraction is None:
        raise ReviewConflictError("This letter has no extracted values to review yet.")

    extracted = getattr(job.result.extraction, request.field)
    original_value = extracted.model_dump(mode="json")["value"]
    if original_value is None:
        raise ReviewInvalidError(
            "This value was not found in the letter, so there is nothing to review."
        )

    note = _clean(request.note)
    final_input = _clean(request.final_value)
    in_force = current_decisions(job.review_decisions).get(request.field)
    undoes: str | None = None

    if request.action is ReviewAction.UNDONE:
        if _blank(request.undoes):
            raise ReviewInvalidError("Say which decision to undo.")
        if final_input is not None:
            raise ReviewInvalidError("An undo cannot carry a value.")
        if in_force is None or in_force.id != request.undoes:
            raise ReviewConflictError(
                "Only the decision currently in force for this value can be undone."
            )
        undoes = request.undoes
        final_value = None
    else:
        if request.undoes is not None:
            raise ReviewInvalidError("Only an undo can point at another decision.")
        if in_force is not None:
            raise ReviewConflictError("This value already has a decision. Undo it first.")
        if request.action is ReviewAction.CONFIRMED:
            if final_input is not None:
                raise ReviewInvalidError("To change the value, use Correct it instead.")
            final_value = _display(original_value)
        elif request.action is ReviewAction.CORRECTED:
            if final_input is None:
                raise ReviewInvalidError("Enter the correct value.")
            if note is None:
                raise ReviewInvalidError("Say what you saw on the page.")
            final_value = _check_corrected_value(request.field, final_input)
        else:  # ASKED_SENDER
            if final_input is not None:
                raise ReviewInvalidError("Asking the sender cannot carry a value.")
            if note is None:
                raise ReviewInvalidError("Say what the sender needs to confirm.")
            final_value = None

    decision = ReviewDecision(
        id=decision_id,
        created_at=now,
        field=request.field,
        action=request.action,
        original_value=original_value,
        original_confidence=extracted.confidence,
        final_value=final_value,
        note=note,
        undoes=undoes,
    )
    return job.model_copy(update={"review_decisions": [*job.review_decisions, decision]})
