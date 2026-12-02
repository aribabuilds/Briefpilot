from typing import Literal

from anthropic import AsyncAnthropic

from app.schemas.ai import (
    DocumentExplanationRequest,
    DocumentExplanationResult,
    DocumentExtractionRequest,
)
from app.schemas.classification import ClassificationRequest, ClassificationResult
from app.schemas.extraction import LetterExtraction
from app.services.ai.base import AIService
from app.services.ai.classification_parsing import parse_classification_response
from app.services.ai.explanation_parsing import parse_explanation_response
from app.services.ai.extraction_parsing import parse_letter_extraction
from app.services.ai.prompts.classify import (
    CLASSIFICATION_SYSTEM_INSTRUCTION,
    build_classification_user_message,
)
from app.services.ai.prompts.explain import (
    EXPLANATION_SYSTEM_INSTRUCTION,
    build_explanation_user_message,
)
from app.services.ai.prompts.extract import (
    EXTRACTION_SYSTEM_INSTRUCTION,
    build_extraction_user_message,
)

AnthropicEffort = Literal["low", "medium", "high"]


class AnthropicService(AIService):
    """Anthropic Claude via the Messages API — a PAID, opt-in provider.

    Same contract as the other adapters: provider-portable prompts in, raw
    text out, and the shared lenient parsers turn that text into schemas. So
    a refusal or an empty reply degrades to null fields (null-not-guess)
    rather than raising.

    `effort` is the model's thinking-depth / token-spend knob; server-side
    refusal fallbacks re-run a declined request on a fallback model inside
    the same call instead of returning nothing.
    """

    _FALLBACK_BETA = "server-side-fallback-2026-07-01"

    def __init__(self, api_key: str, model: str, effort: AnthropicEffort) -> None:
        self._client = AsyncAnthropic(api_key=api_key)
        self._model = model
        self._effort: AnthropicEffort = effort

    async def _complete(self, system: str, user_message: str) -> str:
        response = await self._client.beta.messages.create(
            model=self._model,
            max_tokens=16000,
            system=system,
            messages=[{"role": "user", "content": user_message}],
            output_config={"effort": self._effort},
            betas=[self._FALLBACK_BETA],
            fallbacks="default",
        )
        if response.stop_reason == "refusal":
            return ""
        return "".join(block.text for block in response.content if block.type == "text")

    async def extract_document(self, request: DocumentExtractionRequest) -> LetterExtraction:
        text = await self._complete(
            EXTRACTION_SYSTEM_INSTRUCTION, build_extraction_user_message(request.content)
        )
        return parse_letter_extraction(text)

    async def explain_document(
        self, request: DocumentExplanationRequest
    ) -> DocumentExplanationResult:
        text = await self._complete(
            EXPLANATION_SYSTEM_INSTRUCTION,
            build_explanation_user_message(request.content, request.extraction),
        )
        return parse_explanation_response(text)

    async def classify_document(self, request: ClassificationRequest) -> ClassificationResult:
        text = await self._complete(
            CLASSIFICATION_SYSTEM_INSTRUCTION, build_classification_user_message(request.content)
        )
        return parse_classification_response(text)
