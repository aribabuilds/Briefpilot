# Architecture Decision Records

An ADR captures a decision that is **expensive to reverse** — one where a future
reader would otherwise ask "why on earth is it like this?" and get no answer.

Routine choices (a library version, a file name) do not get an ADR. Things that
constrain later milestones do.

## Index

| # | Title | Status | Milestone |
|---|-------|--------|-----------|
| [0001](0001-local-first-zero-cost-demo-strategy.md) | Local-first, zero-cost demo strategy (no hosted deployment) | Accepted | M1 |
| [0002](0002-ocr-and-coordinate-schema.md) | OCR engine (Tesseract) and the normalized coordinate schema | Accepted | M3 |
| [0003](0003-free-tier-llm-default-and-aiservice-naming.md) | Free-tier LLM default (Gemini) and the `AIService` naming | Accepted | M8 |
| [0004](0004-extraction-schema-one-schema-not-per-type.md) | Extraction contract: one common `LetterExtraction` schema, not per-type | Accepted | M9 |
| [0005](0005-validation-issues-additive-field-on-extractedfield.md) | `validation_issues`: an additive field on the frozen `ExtractedField` | Accepted | M11 |
| [0006](0006-eval-scoring-taxonomy-five-outcomes-not-a-boolean.md) | Eval scoring taxonomy: five outcomes, not a pass/fail boolean | Accepted | M12 |
| [0007](0007-grounded-explanation-and-the-advice-linter.md) | Grounded explanation: two independent safeguards, not one | Accepted | M15 |
| [0008](0008-document-viewer-serves-raw-rasterized-pages.md) | Document viewer serves raw rasterized pages, not OCR-preprocessed ones | Accepted | M18 |
| [0009](0009-retention-in-process-asyncio-sweep.md) | Retention enforced by an in-process asyncio sweep, not an external scheduler | Accepted | M22 |
| [0010](0010-hardening-in-process-no-external-infra.md) | Hardening stays in-process; LLM prompts get defense-in-depth, not a gateway | Accepted | M24 |
| [0011](0011-anthropic-claude-as-opt-in-paid-provider.md) | Anthropic Claude as an opt-in, paid `AIService` provider | Accepted | post-M30 |
| [0012](0012-reviewer-decisions-and-review-log.md) | Reviewer decisions and the review log: uncertain values need a person before anything becomes a task | Accepted | post-M30 |

## Format

Each record uses the same headings: **Context**, **Decision**, **Alternatives
considered**, **Consequences**, **Revisit when**. Write it in plain language, on the
day the decision is made — a reconstructed ADR reads like a reconstructed ADR.

Status is one of `Proposed`, `Accepted`, `Superseded by ADR-NNNN`. Records are
immutable once accepted: to change a decision, write a new ADR that supersedes it.
