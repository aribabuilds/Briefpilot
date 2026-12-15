"""Reviewer decisions (ADR-0012).

A reviewer can confirm, correct or escalate ("ask the sender") an extracted
value, and undo an earlier decision. Every decision is appended to the job's
review log and never edited in place: an undo is a new entry pointing at the
one it cancels, so the log is a complete history of who-decided-what.

The original value and confidence are always copied server-side from the
extraction, never taken from the request, so the log cannot be made to
misstate what the system produced.

Decisions are document data: they live on the Job, so one-click delete and
the 24h purge remove them together with the document.
"""

from datetime import datetime
from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ReviewField = Literal[
    "sender",
    "letter_date",
    "deadline",
    "amount",
    "legal_references",
    "required_actions",
]

NOTE_MAX_LENGTH = 300


class ReviewAction(StrEnum):
    CONFIRMED = "confirmed"
    CORRECTED = "corrected"
    ASKED_SENDER = "asked_sender"
    UNDONE = "undone"


class ReviewRequest(BaseModel):
    """Body of POST /jobs/{id}/review. Which of final_value / note / undoes
    are required depends on the action; JobService checks that, so the
    error messages can be specific.

    Unknown keys are rejected, not ignored: a client that sends its own
    original_value or original_confidence gets a 422, so it can never
    believe it set them."""

    model_config = ConfigDict(extra="forbid")

    field: ReviewField
    action: ReviewAction
    final_value: str | None = Field(default=None, max_length=NOTE_MAX_LENGTH)
    note: str | None = Field(default=None, max_length=NOTE_MAX_LENGTH)
    undoes: str | None = None


class ReviewDecision(BaseModel):
    id: str
    created_at: datetime
    field: ReviewField
    action: ReviewAction
    # JSON form of the extracted value at decision time: a string (dates as
    # ISO, amounts as a decimal string) or a list of strings.
    original_value: str | list[str] | None
    original_confidence: float
    # The value the reviewer stands behind: the original for "confirmed", the
    # typed value for "corrected", null for "asked_sender" and "undone".
    final_value: str | None
    note: str | None
    # Set only on "undone": the id of the decision it cancels.
    undoes: str | None
