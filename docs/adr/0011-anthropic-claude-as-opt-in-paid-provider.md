# ADR-0011 — Anthropic Claude as an opt-in, paid `AIService` provider

- **Status:** Accepted
- **Milestone:** post-M30 (owner request)
- **Date:** 2026-12-02

## Context

The owner chose to run BriefPilot locally on Anthropic's Claude Sonnet 5.5 (effort
`medium`) instead of Gemini's free tier, and supplied her own API key. This is a paid
API, so under `CLAUDE.md` §3 it may only be used with the owner's explicit decision,
and that decision has now been made. ADR-0003 already treats paid providers
(OpenAI, Azure) as opt-in adapters behind the same interface. This ADR adds a fourth
adapter and does not change that rule.

## Decision

- Add `AnthropicService` (`app/services/ai/providers/anthropic_service.py`), selected with
  `AI_PROVIDER=anthropic`. It is configured through `ANTHROPIC_API_KEY`,
  `ANTHROPIC_MODEL` (default `claude-sonnet-5-5`) and `ANTHROPIC_EFFORT`
  (`low|medium|high`, default `medium`).
- It reuses the shared, provider-portable prompts and lenient parsers exactly as
  the other adapters do. No prompt was forked per provider.
- Requests opt into the API's server-side refusal fallback (`fallbacks: "default"`).
  A response that still ends in `refusal` returns empty text, which the parsers turn
  into null fields. This matches the null-not-guess rule; a fabricated answer would
  break it.
- **The repository default stays `gemini`.** Only the owner's local, gitignored
  `.env` selects `anthropic`. A recruiter cloning the repo still gets a zero-cost
  setup.

## Alternatives considered

- **Make `anthropic` the code default.** Rejected because it would silently turn
  every fresh clone and CI run into a paid configuration, contradicting §3 and the
  README.
- **Use structured outputs (`output_config.format`) with a JSON schema.** This was
  deferred, not rejected. It would give stronger format guarantees, but it is
  Anthropic-only and would split the single parsing path that the eval suite and
  the other adapters share.
- **Rename the settings to generic `LLM_PROVIDER` / `LLM_MODEL` / `LLM_EFFORT`.**
  Rejected for now. It would rename settings for every provider, and the existing
  `AI_PROVIDER` plus provider-prefixed variables are documented across the README
  and ADR-0003.

## Consequences

- With a valid key, the full journey works end to end: classification, extraction,
  explanation, checklist and source highlighting. This was verified live on a
  synthetic Finanzamt reminder.
- Each processed letter now costs money (three Messages calls per letter).
- **Any eval scorecard produced on this provider is not comparable with a Gemini
  one.** Per `CLAUDE.md` §5, record which provider and model produced each eval run.

## Revisit when

- Real golden letters exist and an eval can compare Gemini and Claude per field.
- The free tier proves unreliable enough that the owner decides to fund the demo.
