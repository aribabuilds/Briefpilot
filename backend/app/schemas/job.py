from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel

from app.schemas.classification import DocumentType
from app.schemas.explanation import ExplanationResult
from app.schemas.extraction import LetterExtraction
from app.schemas.review import ReviewDecision


class JobStatus(StrEnum):
    PROCESSING = "processing"
    DONE = "done"
    # OCR ran but the output is too unreliable to show — the user should retake.
    # Distinct from FAILED, where OCR could not run at all.
    LOW_QUALITY = "low_quality"
    FAILED = "failed"


class JobResult(BaseModel):
    # The real OCR outcome (M5). Full word-level geometry lives in the server-side
    # OcrDocument and surfaces to the client when the overlay needs it (M18); for
    # now the result carries the extracted text and a summary the user can see.
    filename: str
    page_count: int
    word_count: int
    mean_confidence: float
    text: str
    # Null-not-guess (M8): classification is best-effort and never blocks the
    # job. Missing entirely (no key yet, a network error) or genuinely unsure
    # both look the same here — null — rather than a guessed type.
    doc_type: DocumentType | None = None
    doc_type_confidence: float | None = None
    # Null-not-guess (M10): extraction is best-effort and independent of
    # classification -- either can succeed or fail on its own.
    extraction: LetterExtraction | None = None
    # Null-not-guess (M15): explanation is best-effort and independent of
    # classification -- grounded on document.text plus whatever extraction
    # produced (possibly all-null), never blocking the job either.
    explanation: ExplanationResult | None = None


class Job(BaseModel):
    id: str
    status: JobStatus
    filename: str
    created_at: datetime
    result: JobResult | None = None
    error: str | None = None  # set when status is FAILED
    # Additive (ADR-0012): the append-only review log. Stored on the job so
    # delete and the 24h purge remove it together with the document.
    review_decisions: list[ReviewDecision] = []


class JobCreatedResponse(BaseModel):
    id: str
    status: JobStatus
