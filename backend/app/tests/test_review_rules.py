"""Unit tests for services/review.py rules that the API tests do not pin down
directly: which decision is "in force", and that apply_review is pure."""

from datetime import UTC, date, datetime, timedelta

import pytest

from app.repositories.job_repository import InMemoryJobRepository
from app.schemas.extraction import ExtractedField, LetterExtraction
from app.schemas.job import Job, JobResult, JobStatus
from app.schemas.review import ReviewAction, ReviewDecision, ReviewRequest
from app.services.review import ReviewConflictError, apply_review, current_decisions

T0 = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)


def _decision(
    id_: str, field: str, action: ReviewAction, minutes: int, undoes: str | None = None
) -> ReviewDecision:
    return ReviewDecision(
        id=id_,
        created_at=T0 + timedelta(minutes=minutes),
        field=field,
        action=action,
        original_value="x",
        original_confidence=0.4,
        final_value=None,
        note=None,
        undoes=undoes,
    )


def _job() -> Job:
    extraction = LetterExtraction(
        sender=ExtractedField(value="Finanzamt", confidence=0.4),
        letter_date=ExtractedField(value=date(2026, 12, 15), confidence=0.95),
        deadline=ExtractedField[date](value=None, confidence=0.0),
        amount=ExtractedField(value=None, confidence=0.0),
        legal_references=ExtractedField[list[str]](value=None, confidence=0.0),
        required_actions=ExtractedField[list[str]](value=None, confidence=0.0),
    )
    return Job(
        id="j",
        status=JobStatus.DONE,
        filename="f.pdf",
        created_at=T0,
        result=JobResult(
            filename="f.pdf",
            page_count=1,
            word_count=1,
            mean_confidence=0.9,
            text="t",
            extraction=extraction,
        ),
    )


def test_no_decisions_means_nothing_in_force() -> None:
    assert current_decisions([]) == {}


def test_latest_decision_per_field_is_in_force() -> None:
    a = _decision("a", "amount", ReviewAction.CONFIRMED, 0)
    b = _decision("b", "deadline", ReviewAction.ASKED_SENDER, 1)
    assert current_decisions([b, a]) == {"amount": a, "deadline": b}


def test_an_undone_decision_is_not_in_force() -> None:
    a = _decision("a", "amount", ReviewAction.CONFIRMED, 0)
    undo = _decision("u", "amount", ReviewAction.UNDONE, 1, undoes="a")
    assert current_decisions([a, undo]) == {}


def test_a_decision_after_an_undo_is_in_force() -> None:
    a = _decision("a", "amount", ReviewAction.CONFIRMED, 0)
    undo = _decision("u", "amount", ReviewAction.UNDONE, 1, undoes="a")
    c = _decision("c", "amount", ReviewAction.ASKED_SENDER, 2)
    assert current_decisions([a, undo, c]) == {"amount": c}


def test_apply_review_does_not_mutate_the_job_passed_in() -> None:
    job = _job()
    updated = apply_review(
        job,
        ReviewRequest(field="sender", action=ReviewAction.CONFIRMED),
        decision_id="d",
        now=T0,
    )
    assert job.review_decisions == []
    assert len(updated.review_decisions) == 1
    assert updated.result == job.result


def test_failed_rule_inside_modify_writes_nothing() -> None:
    repository = InMemoryJobRepository()
    job = _job()
    repository.add(job)
    request = ReviewRequest(field="sender", action=ReviewAction.CONFIRMED)
    repository.modify(job.id, lambda j: apply_review(j, request, decision_id="1", now=T0))

    with pytest.raises(ReviewConflictError):
        repository.modify(job.id, lambda j: apply_review(j, request, decision_id="2", now=T0))

    stored = repository.get(job.id)
    assert stored is not None
    assert [d.id for d in stored.review_decisions] == ["1"]


def test_modify_on_a_missing_job_writes_nothing() -> None:
    repository = InMemoryJobRepository()
    assert repository.modify("gone", lambda j: j) is None
    assert repository.get("gone") is None
