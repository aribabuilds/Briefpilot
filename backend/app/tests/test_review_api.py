"""Reviewer decisions (ADR-0012), tested through the real endpoint.

The job is produced by the real JobService pipeline (link_source_spans and
validate_extraction included) with a faked OCR document and extractor, so
the values a reviewer acts on carry the same confidences and flags the
product really assigns: sender traced, amount and required actions
unverified (capped at 0.4), deadline flagged (capped at 0.2).
"""

from collections.abc import Callable, Iterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
import structlog
from fastapi.testclient import TestClient

from app.main import app
from app.repositories.document_store import InMemoryDocumentStore
from app.repositories.job_repository import InMemoryJobRepository
from app.schemas.extraction import ExtractedField, LetterExtraction
from app.schemas.ocr import BBox, OcrDocument, OcrPage, OcrWord
from app.services.job_service import Executor, ExtractorRunner, JobService, get_job_service
from app.services.rate_limiter import RateLimiter, get_upload_rate_limiter

PDF = ("letter.pdf", b"%PDF-1.4 fake", "application/pdf")
NOTE = "Deadline is before letter date. Asked sender to confirm."


class _SyncExecutor:
    def submit(self, fn: Callable[..., object], /, *args: object) -> object:
        fn(*args)
        return None


class _NeverRuns:
    """Leaves the job PROCESSING, as if the pipeline had not finished yet."""

    def submit(self, fn: Callable[..., object], /, *args: object) -> object:
        return None


def _document() -> OcrDocument:
    words = [
        OcrWord(
            text=text,
            page=0,
            bbox=BBox(x=0.1 * i, y=0.1, width=0.1, height=0.05),
            confidence=0.95,
        )
        for i, text in enumerate(["Finanzamt", "Musterstadt", "Steuer", "Brief", "Text"])
    ]
    return OcrDocument(pages=[OcrPage(page=0, width=1000, height=1400, words=words)])


def _extraction(text: str) -> LetterExtraction:
    return LetterExtraction(
        sender=ExtractedField(value="Finanzamt Musterstadt", confidence=0.95),
        letter_date=ExtractedField(value=date(2026, 12, 15), confidence=0.95),
        deadline=ExtractedField(value=date(2026, 12, 10), confidence=0.95),
        amount=ExtractedField(value=Decimal("250.00"), confidence=0.9),
        legal_references=ExtractedField(value=None, confidence=0.0),
        required_actions=ExtractedField(
            value=["Pay the surcharge", "Quote the tax number"], confidence=0.9
        ),
    )


def _service(
    *, executor: Executor | None = None, extractor: ExtractorRunner | None = _extraction
) -> JobService:
    return JobService(
        InMemoryJobRepository(),
        lambda content, ct: _document(),
        executor or _SyncExecutor(),
        min_mean_confidence=0.5,
        min_word_count=1,
        extractor=extractor,
        document_store=InMemoryDocumentStore(),
    )


@pytest.fixture(autouse=True)
def _clear_overrides() -> Iterator[None]:
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


def _use(service: JobService) -> JobService:
    app.dependency_overrides[get_job_service] = lambda: service
    return service


def _done_job(client: TestClient) -> str:
    _use(_service())
    job_id: str = client.post("/api/v1/jobs", files={"file": PDF}).json()["id"]
    return job_id


def _review(client: TestClient, job_id: str, **body: Any) -> Any:
    return client.post(f"/api/v1/jobs/{job_id}/review", json=body)


# --- the pipeline produced what these tests assume ---------------------------


def test_fixture_job_has_the_states_the_review_is_about(client: TestClient) -> None:
    job_id = _done_job(client)
    extraction = client.get(f"/api/v1/jobs/{job_id}").json()["result"]["extraction"]
    assert extraction["sender"]["source_span"] is not None  # traced
    assert extraction["amount"]["source_span"] is None  # unverified
    assert extraction["amount"]["confidence"] == pytest.approx(0.4)
    assert extraction["deadline"]["validation_issues"] == ["deadline_before_letter_date"]
    assert extraction["deadline"]["confidence"] == pytest.approx(0.2)


# --- happy paths: all four actions -------------------------------------------


def test_confirm_records_the_original_as_final(client: TestClient) -> None:
    job_id = _done_job(client)
    response = _review(client, job_id, field="amount", action="confirmed")

    assert response.status_code == 200
    [decision] = response.json()["review_decisions"]
    assert decision["field"] == "amount"
    assert decision["action"] == "confirmed"
    assert decision["original_value"] == "250.00"
    assert decision["original_confidence"] == pytest.approx(0.4)
    assert decision["final_value"] == "250.00"
    assert decision["note"] is None
    assert decision["undoes"] is None
    assert decision["id"] and decision["created_at"]


def test_confirm_a_list_field_joins_items_for_the_final_value(client: TestClient) -> None:
    job_id = _done_job(client)
    [decision] = _review(client, job_id, field="required_actions", action="confirmed").json()[
        "review_decisions"
    ]
    assert decision["original_value"] == ["Pay the surcharge", "Quote the tax number"]
    assert decision["final_value"] == "Pay the surcharge; Quote the tax number"


def test_correct_records_the_typed_value_and_note(client: TestClient) -> None:
    job_id = _done_job(client)
    response = _review(
        client,
        job_id,
        field="deadline",
        action="corrected",
        final_value=" 2027-01-10 ",
        note="  The letter says 10 January.  ",
    )

    assert response.status_code == 200
    [decision] = response.json()["review_decisions"]
    assert decision["original_value"] == "2026-12-10"
    assert decision["original_confidence"] == pytest.approx(0.2)
    assert decision["final_value"] == "2027-01-10"
    assert decision["note"] == "The letter says 10 January."


def test_correct_amount_accepts_a_decimal_comma(client: TestClient) -> None:
    job_id = _done_job(client)
    [decision] = _review(
        client, job_id, field="amount", action="corrected", final_value="250,50", note="Seen."
    ).json()["review_decisions"]
    assert decision["final_value"] == "250.50"


def test_ask_sender_records_the_note_and_no_final_value(client: TestClient) -> None:
    job_id = _done_job(client)
    response = _review(client, job_id, field="deadline", action="asked_sender", note=NOTE)

    assert response.status_code == 200
    [decision] = response.json()["review_decisions"]
    assert decision["action"] == "asked_sender"
    assert decision["final_value"] is None
    assert decision["note"] == NOTE


def test_undo_appends_an_entry_and_frees_the_value_for_a_new_decision(
    client: TestClient,
) -> None:
    job_id = _done_job(client)
    first = _review(client, job_id, field="amount", action="confirmed").json()["review_decisions"][
        0
    ]

    undo = _review(client, job_id, field="amount", action="undone", undoes=first["id"])
    assert undo.status_code == 200
    log = undo.json()["review_decisions"]
    assert [d["action"] for d in log] == ["confirmed", "undone"]
    assert log[1]["undoes"] == first["id"]
    assert log[1]["final_value"] is None
    assert log[0] == first  # the undone decision stays in the log, unchanged

    again = _review(client, job_id, field="amount", action="asked_sender", note="Unsure.")
    assert again.status_code == 200
    assert len(again.json()["review_decisions"]) == 3


def test_reviewing_never_changes_the_extraction(client: TestClient) -> None:
    job_id = _done_job(client)
    before = client.get(f"/api/v1/jobs/{job_id}").json()["result"]
    _review(client, job_id, field="amount", action="confirmed")
    _review(
        client, job_id, field="deadline", action="corrected", final_value="2027-01-10", note="x"
    )
    after = client.get(f"/api/v1/jobs/{job_id}").json()["result"]
    assert after == before


def test_decisions_are_visible_on_a_later_get(client: TestClient) -> None:
    job_id = _done_job(client)
    _review(client, job_id, field="amount", action="confirmed")
    assert len(client.get(f"/api/v1/jobs/{job_id}").json()["review_decisions"]) == 1


def test_a_new_job_starts_with_an_empty_log(client: TestClient) -> None:
    job_id = _done_job(client)
    assert client.get(f"/api/v1/jobs/{job_id}").json()["review_decisions"] == []


# --- originals are taken server-side ------------------------------------------


@pytest.mark.parametrize(
    "extra",
    [{"original_value": "999.00"}, {"original_confidence": 1.0}, {"id": "mine"}],
)
def test_client_cannot_supply_originals_or_ids(client: TestClient, extra: dict[str, Any]) -> None:
    job_id = _done_job(client)
    response = _review(client, job_id, field="amount", action="confirmed", **extra)
    assert response.status_code == 422
    assert client.get(f"/api/v1/jobs/{job_id}").json()["review_decisions"] == []


# --- validation errors ---------------------------------------------------------


def test_unknown_job_is_404(client: TestClient) -> None:
    _use(_service())
    response = _review(client, "does-not-exist", field="amount", action="confirmed")
    assert response.status_code == 404


def test_job_still_processing_is_409(client: TestClient) -> None:
    _use(_service(executor=_NeverRuns()))
    job_id = client.post("/api/v1/jobs", files={"file": PDF}).json()["id"]
    response = _review(client, job_id, field="amount", action="confirmed")
    assert response.status_code == 409


def test_job_without_extraction_is_409(client: TestClient) -> None:
    _use(_service(extractor=None))
    job_id = client.post("/api/v1/jobs", files={"file": PDF}).json()["id"]
    response = _review(client, job_id, field="amount", action="confirmed")
    assert response.status_code == 409


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ({"field": "legal_references", "action": "confirmed"}, "not found in the letter"),
        ({"field": "amount", "action": "confirmed", "final_value": "1"}, "Correct it"),
        ({"field": "deadline", "action": "corrected", "note": "x"}, "correct value"),
        (
            {"field": "deadline", "action": "corrected", "final_value": "2027-01-10"},
            "what you saw",
        ),
        (
            {"field": "deadline", "action": "corrected", "final_value": "2027-01-10", "note": "  "},
            "what you saw",
        ),
        (
            {"field": "deadline", "action": "corrected", "final_value": "10.01.2027", "note": "x"},
            "YYYY-MM-DD",
        ),
        (
            {"field": "amount", "action": "corrected", "final_value": "abc", "note": "x"},
            "as a number",
        ),
        (
            {"field": "amount", "action": "corrected", "final_value": "NaN", "note": "x"},
            "as a number",
        ),
        ({"field": "deadline", "action": "asked_sender"}, "sender needs to confirm"),
        (
            {"field": "deadline", "action": "asked_sender", "note": "x", "final_value": "1"},
            "cannot carry a value",
        ),
        ({"field": "amount", "action": "undone"}, "which decision"),
        ({"field": "amount", "action": "confirmed", "undoes": "abc"}, "Only an undo"),
    ],
)
def test_invalid_requests_are_422_with_a_plain_message(
    client: TestClient, body: dict[str, Any], message: str
) -> None:
    job_id = _done_job(client)
    response = _review(client, job_id, **body)
    assert response.status_code == 422
    assert message in response.json()["detail"]
    assert client.get(f"/api/v1/jobs/{job_id}").json()["review_decisions"] == []


@pytest.mark.parametrize(
    "body",
    [
        {"field": "amount", "action": "asked_sender", "note": "a" * 301},
        {"field": "amount", "action": "corrected", "final_value": "1" * 301, "note": "x"},
        {"field": "postcode", "action": "confirmed"},
        {"field": "amount", "action": "approved"},
        {"action": "confirmed"},
    ],
)
def test_malformed_requests_are_rejected_by_the_schema(
    client: TestClient, body: dict[str, Any]
) -> None:
    job_id = _done_job(client)
    assert _review(client, job_id, **body).status_code == 422


def test_note_of_exactly_300_characters_is_accepted(client: TestClient) -> None:
    job_id = _done_job(client)
    response = _review(client, job_id, field="amount", action="asked_sender", note="a" * 300)
    assert response.status_code == 200


def test_second_decision_on_a_decided_value_is_409(client: TestClient) -> None:
    job_id = _done_job(client)
    _review(client, job_id, field="amount", action="confirmed")
    response = _review(client, job_id, field="amount", action="asked_sender", note="x")
    assert response.status_code == 409
    assert "Undo it first" in response.json()["detail"]


def test_undo_of_an_unknown_decision_is_409(client: TestClient) -> None:
    job_id = _done_job(client)
    _review(client, job_id, field="amount", action="confirmed")
    response = _review(client, job_id, field="amount", action="undone", undoes="not-an-id")
    assert response.status_code == 409


def test_undo_of_another_fields_decision_is_409(client: TestClient) -> None:
    job_id = _done_job(client)
    decision = _review(client, job_id, field="amount", action="confirmed").json()[
        "review_decisions"
    ][0]
    response = _review(client, job_id, field="deadline", action="undone", undoes=decision["id"])
    assert response.status_code == 409


def test_undoing_twice_is_409(client: TestClient) -> None:
    job_id = _done_job(client)
    decision = _review(client, job_id, field="amount", action="confirmed").json()[
        "review_decisions"
    ][0]
    _review(client, job_id, field="amount", action="undone", undoes=decision["id"])
    response = _review(client, job_id, field="amount", action="undone", undoes=decision["id"])
    assert response.status_code == 409


def test_undo_carrying_a_value_is_422(client: TestClient) -> None:
    job_id = _done_job(client)
    decision = _review(client, job_id, field="amount", action="confirmed").json()[
        "review_decisions"
    ][0]
    response = _review(
        client, job_id, field="amount", action="undone", undoes=decision["id"], final_value="1"
    )
    assert response.status_code == 422


def test_review_is_rate_limited(client: TestClient) -> None:
    job_id = _done_job(client)
    limiter = RateLimiter(max_requests=1, window_seconds=60)
    app.dependency_overrides[get_upload_rate_limiter] = lambda: limiter
    assert _review(client, job_id, field="amount", action="confirmed").status_code == 200
    assert _review(client, job_id, field="sender", action="confirmed").status_code == 429


# --- privacy: decisions are document data ---------------------------------------


def test_delete_removes_the_decisions_with_the_document(client: TestClient) -> None:
    job_id = _done_job(client)
    _review(client, job_id, field="deadline", action="asked_sender", note=NOTE)

    assert client.delete(f"/api/v1/jobs/{job_id}").status_code == 204
    assert client.get(f"/api/v1/jobs/{job_id}").status_code == 404
    # A review arriving after the delete must not bring the job back.
    assert _review(client, job_id, field="amount", action="confirmed").status_code == 404
    assert client.get(f"/api/v1/jobs/{job_id}").status_code == 404


def test_purge_removes_the_decisions_with_the_document(client: TestClient) -> None:
    service = _use(_service())
    job_id = client.post("/api/v1/jobs", files={"file": PDF}).json()["id"]
    _review(client, job_id, field="deadline", action="asked_sender", note=NOTE)

    purged = service.purge_expired(
        now=datetime.now(UTC) + timedelta(hours=25), max_age=timedelta(hours=24)
    )

    assert purged == [job_id]
    assert service.get_job(job_id) is None
    assert _review(client, job_id, field="amount", action="confirmed").status_code == 404


def test_notes_and_values_never_reach_the_logs(client: TestClient) -> None:
    job_id = _done_job(client)
    with structlog.testing.capture_logs() as logs:
        _review(
            client,
            job_id,
            field="deadline",
            action="corrected",
            final_value="2027-01-10",
            note="Secret note text",
        )

    [entry] = [log for log in logs if log["event"] == "review_decision_recorded"]
    assert entry["field"] == "deadline"
    assert entry["action"] == "corrected"
    rendered = repr(logs)
    assert "Secret note text" not in rendered
    assert "2027-01-10" not in rendered
    assert "2026-12-10" not in rendered
