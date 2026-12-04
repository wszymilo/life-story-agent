"""Tests for summary generator service."""

import re
from datetime import date
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from api.schemas.summary import GroundingValidation
from services import summary_generator
from services.narrative_errors import NarrativeUngroundedError
from services.summary_generator import (
    _generate_summary_text,
    _generate_title,
    _validate_grounding,
    generate_summary,
)


class MockResponse:
    def __init__(self, content: str):
        self.content = content


class MockChoice:
    def __init__(self, content: str):
        self.message = MagicMock(content=content)


class MockCompletion:
    def __init__(self, content: str):
        self.choices = [MockChoice(content)]


class MockParsedResult:
    def __init__(self, is_grounded: bool, reason: str = ""):
        self.is_grounded = is_grounded
        self.reason = reason


class MockChoiceParsed:
    def __init__(self, is_grounded: bool, reason: str = ""):
        self.message = MagicMock(parsed=MockParsedResult(is_grounded, reason))


class MockCompletionParsed:
    def __init__(self, is_grounded: bool, reason: str = ""):
        self.choices = [MockChoiceParsed(is_grounded, reason)]


class FakeOpenAIClient:
    """Deterministic OpenAI stand-in that records calls in order.

    Dispatches by the system prompt so each generator, reviewer, title, and
    time-anchor step is identifiable without inspecting service internals.
    """

    def __init__(
        self,
        review_verdicts: list[tuple[bool, str]],
        summary_texts: list[str],
        title: str = "Generated Title",
        time_anchor: str = "1950-01-01",
    ):
        self.calls: list[tuple[str, list[dict]]] = []
        self._review_verdicts = list(review_verdicts)
        self._summary_texts = list(summary_texts)
        self._title = title
        self._time_anchor = time_anchor
        self.chat = SimpleNamespace(
            completions=SimpleNamespace(create=self._create)
        )
        self.beta = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(parse=self._parse)
            )
        )

    async def _create(self, **kwargs):
        messages = kwargs["messages"]
        label = _classify(messages[0]["content"])
        self.calls.append((label, messages))
        if label == "title":
            return MockCompletion(self._title)
        if label == "time_anchor":
            return MockCompletion(self._time_anchor)
        return MockCompletion(self._summary_texts.pop(0))

    async def _parse(self, **kwargs):
        self.calls.append(("reviewer", kwargs["messages"]))
        is_grounded, reason = self._review_verdicts.pop(0)
        return MockCompletionParsed(is_grounded, reason)

    def labels(self) -> list[str]:
        """Return the ordered step labels recorded so far."""
        return [label for label, _ in self.calls]

    def system_prompts(self, label: str) -> list[str]:
        """Return each system prompt recorded for a given step label."""
        return [
            messages[0]["content"]
            for call_label, messages in self.calls
            if call_label == label
        ]


def _classify(system_prompt: str) -> str:
    if "previous summary you generated" in system_prompt:
        return "regenerator"
    if "expert biographer" in system_prompt:
        return "generator"
    if "title generator" in system_prompt:
        return "title"
    if "date extraction specialist" in system_prompt:
        return "time_anchor"
    raise AssertionError(f"Unrecognised system prompt: {system_prompt[:60]}")


def _install_fake_client(monkeypatch, client: FakeOpenAIClient) -> None:
    monkeypatch.setattr(summary_generator, "create_openai_client", lambda api_key: client)


class TestGenerateSummaryUnit:
    """Unit tests for summary generator - testing each function separately."""

    @pytest.mark.asyncio
    async def test_generate_summary_text(self):
        """Test generator creates summary text."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            return_value=MockCompletion("This is my life story summary.")
        )

        result = await _generate_summary_text(
            mock_client,
            "I was born in 1950 in Warsaw.",
            "pl"
        )

        assert "life story" in result.lower()
        mock_client.chat.completions.create.assert_called_once()

    @pytest.mark.asyncio
    async def test_validate_grounding_grounded(self):
        """Test reviewer approves grounded summary via structured output."""
        mock_client = AsyncMock()
        mock_client.beta.chat.completions.parse = AsyncMock(
            return_value=MockCompletionParsed(True, "")
        )

        is_grounded, reason = await _validate_grounding(
            mock_client,
            "I was born in Warsaw.",
            "I was born in Warsaw. I had a dog.",
            "pl"
        )

        assert is_grounded is True
        mock_client.beta.chat.completions.parse.assert_called_once()
        call = mock_client.beta.chat.completions.parse.call_args
        assert call.kwargs["response_format"] is GroundingValidation
        user_prompt = call.kwargs["messages"][1]["content"]
        assert "I was born in Warsaw. I had a dog." in user_prompt
        assert "I was born in Warsaw." in user_prompt

    @pytest.mark.asyncio
    async def test_validate_grounding_not_grounded(self):
        """Test reviewer rejects ungrounded summary."""
        mock_client = AsyncMock()
        mock_client.beta.chat.completions.parse = AsyncMock(
            return_value=MockCompletionParsed(False, "Contains facts not in source")
        )

        is_grounded, reason = await _validate_grounding(
            mock_client,
            "I was born in Krakow.",  # Different from source
            "I was born in Warsaw.",
            "pl"
        )

        assert is_grounded is False

    @pytest.mark.asyncio
    async def test_generate_title(self):
        """Test title generation."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            return_value=MockCompletion("Childhood in Warsaw")
        )

        result = await _generate_title(
            mock_client,
            "I was born in 1950 in Warsaw...",
            "pl"
        )

        assert "Warsaw" in result

    @pytest.mark.asyncio
    async def test_generate_title_fallback_on_error(self):
        """Test fallback title on error."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            side_effect=Exception("API error")
        )

        result = await _generate_title(mock_client, "summary", "pl")

        assert result == "My Life Story"


class TestGenerateSummaryIntegration:
    """Integration tests for full summary generation flow."""

    @pytest.mark.asyncio
    async def test_generate_summary_with_transcripts(self):
        """Test summary generation with transcripts only."""
        from services import summary_generator
        original_client = summary_generator.create_openai_client

        mock_client = AsyncMock()

        async def mock_create(*args, **kwargs):
            messages = args[0] if args else kwargs.get("messages", [])
            prompt = messages[0].get("content", "") if messages else ""

            if "title" in prompt.lower():
                return MockCompletion("My Test Title")
            else:
                return MockCompletion("This is my test summary about growing up.")

        mock_client.chat.completions.create = AsyncMock(side_effect=mock_create)
        mock_client.beta.chat.completions.parse = AsyncMock(
            return_value=MockCompletionParsed(True, "")
        )
        summary_generator.create_openai_client = lambda api_key: mock_client

        try:
            result = await generate_summary(
                transcripts=["I was born in Warsaw in 1950."],
                questions_and_answers=[],
                language="pl"
            )

            # Verify it got our mocked response
            assert "summary" in result.model_dump()
            assert result.title == "My Test Title"
            assert result.was_retried is False

        finally:
            summary_generator.create_openai_client = original_client

    @pytest.mark.asyncio
    async def test_generate_summary_retries_on_failure(self):
        """Test that summary retries on grounding failure."""
        from services import summary_generator
        original_client = summary_generator.create_openai_client

        mock_client = AsyncMock()
        parse_call_count = 0

        async def mock_create(*args, **kwargs):
            messages = args[0] if args else kwargs.get("messages", [])
            prompt = messages[0].get("content", "") if messages else ""

            if "title" in prompt.lower():
                return MockCompletion("Test Title")
            else:
                return MockCompletion("Test summary content")

        async def mock_parse(*args, **kwargs):
            nonlocal parse_call_count
            parse_call_count += 1
            if parse_call_count <= 1:
                return MockCompletionParsed(False, "Not grounded")
            return MockCompletionParsed(True, "")

        mock_client.chat.completions.create = AsyncMock(side_effect=mock_create)
        mock_client.beta.chat.completions.parse = AsyncMock(side_effect=mock_parse)
        summary_generator.create_openai_client = lambda api_key: mock_client

        try:
            result = await generate_summary(
                transcripts=["Test transcript"],
                questions_and_answers=[{"question": "Test?", "answer": "Test answer."}],
                language="pl"
            )

            # Should have retried (was_retried should be true because first validation returns false)
            assert result.was_retried is True

        finally:
            summary_generator.create_openai_client = original_client

    @pytest.mark.asyncio
    async def test_generate_summary_requires_content(self):
        """Test that empty content raises error."""
        with pytest.raises(ValueError, match="No content"):
            await generate_summary(
                transcripts=[],
                questions_and_answers=[],
                language="pl"
            )


class TestGeneratorReviewerContract:
    """Pins the promised Generator-Reviewer flow for Captured Stories."""

    @pytest.mark.asyncio
    async def test_calls_generator_reviewer_title_then_time_anchor(self, monkeypatch):
        """A grounded draft runs generator, reviewer, title, then time anchor."""
        client = FakeOpenAIClient(
            review_verdicts=[(True, "")],
            summary_texts=["A grounded summary."],
        )
        _install_fake_client(monkeypatch, client)

        result = await generate_summary(
            transcripts=["I was born in Warsaw in 1950."],
            questions_and_answers=[],
            language="pl",
        )

        assert client.labels() == [
            "generator",
            "reviewer",
            "title",
            "time_anchor",
        ]
        assert result.was_retried is False

    @pytest.mark.asyncio
    async def test_reviewer_prompt_covers_all_four_categories(self, monkeypatch):
        """The reviewer prompt names every category from the ADR."""
        client = FakeOpenAIClient(
            review_verdicts=[(True, "")],
            summary_texts=["A grounded summary."],
        )
        _install_fake_client(monkeypatch, client)

        await generate_summary(
            transcripts=["I was born in Warsaw in 1950."],
            questions_and_answers=[],
            language="pl",
        )

        reviewer_prompt = client.system_prompts("reviewer")[0].lower()
        assert "hallucinations" in reviewer_prompt
        assert "distorted information" in reviewer_prompt
        assert "missing key facts" in reviewer_prompt
        assert "inaccurate time/place" in reviewer_prompt

    @pytest.mark.asyncio
    async def test_rejection_feedback_reaches_regenerator_and_is_reviewed(
        self, monkeypatch
    ):
        """Rejected feedback feeds regeneration, which the reviewer re-checks."""
        client = FakeOpenAIClient(
            review_verdicts=[
                (False, "The wedding year is fabricated."),
                (True, ""),
            ],
            summary_texts=["First draft.", "Corrected draft."],
        )
        _install_fake_client(monkeypatch, client)

        result = await generate_summary(
            transcripts=["I married in 1972."],
            questions_and_answers=[],
            language="pl",
        )

        assert client.labels() == [
            "generator",
            "reviewer",
            "regenerator",
            "reviewer",
            "title",
            "time_anchor",
        ]
        assert "The wedding year is fabricated." in client.system_prompts(
            "regenerator"
        )[0]
        assert client.labels().count("reviewer") == 2
        assert result.was_retried is True

    @pytest.mark.asyncio
    async def test_all_failing_sequence_refuses_after_cap(
        self, monkeypatch
    ):
        """An ungrounded sequence refuses after two feedback retries."""
        client = FakeOpenAIClient(
            review_verdicts=[
                (False, "Still not grounded."),
                (False, "Still not grounded."),
                (False, "Still not grounded."),
            ],
            summary_texts=["Draft one.", "Draft two.", "Draft three."],
        )
        _install_fake_client(monkeypatch, client)

        with pytest.raises(NarrativeUngroundedError) as excinfo:
            await generate_summary(
                transcripts=[
                    "Childhood on the family farm near Krakow in 1948."
                ],
                questions_and_answers=[
                    {"question": "Where?", "answer": "Near Krakow."}
                ],
                language="pl",
            )

        error = excinfo.value
        labels = client.labels()
        assert labels.count("generator") == 1
        assert labels.count("regenerator") == 2
        assert labels.count("reviewer") == 3
        assert "title" not in labels
        assert "time_anchor" not in labels

        assert error.attempts == 3
        assert error.retries == 2
        assert error.material == {"transcripts": 1, "answers": 1}
        assert error.reason == "grounding_failed"
        assert error.suggested_title.startswith("Childhood")
        assert "Draft" not in error.suggested_title
        assert error.suggested_time_anchor == date(1948, 1, 1)

    @pytest.mark.asyncio
    async def test_refusal_str_contains_no_prose(self, monkeypatch):
        """The refusal message carries metadata only, never source or draft text."""
        client = FakeOpenAIClient(
            review_verdicts=[(False, ""), (False, ""), (False, "")],
            summary_texts=["Secret draft one.", "Secret draft two.", "Secret draft three."],
        )
        _install_fake_client(monkeypatch, client)

        with pytest.raises(NarrativeUngroundedError) as excinfo:
            await generate_summary(
                transcripts=["A very private memory about Krakow in 1948."],
                questions_and_answers=[],
                language="pl",
            )

        message = str(excinfo.value)
        assert "Krakow" not in message
        assert "Secret draft" not in message

    @pytest.mark.asyncio
    async def test_refusal_logs_metadata_only(self, monkeypatch):
        """Refusal logging never receives source or draft prose."""
        client = FakeOpenAIClient(
            review_verdicts=[(False, ""), (False, ""), (False, "")],
            summary_texts=["Secret draft one.", "Secret draft two.", "Secret draft three."],
        )
        _install_fake_client(monkeypatch, client)
        fake_logger = MagicMock()
        monkeypatch.setattr(summary_generator, "logger", fake_logger)

        with pytest.raises(NarrativeUngroundedError):
            await generate_summary(
                transcripts=["A very private memory about Krakow in 1948."],
                questions_and_answers=[],
                language="pl",
            )

        logged = repr(fake_logger.mock_calls)
        assert "Krakow" not in logged
        assert "Secret draft" not in logged
        assert "feedback" not in logged

    def test_text_bearing_decorators_disable_io_capture(self):
        """Every summary @observe disables input and output capture."""
        source = Path(summary_generator.__file__).read_text(encoding="utf-8")
        decorators = re.findall(r"@observe\([^)]*\)", source)
        assert decorators
        for decorator in decorators:
            assert "capture_input=False" in decorator
            assert "capture_output=False" in decorator

    @pytest.mark.asyncio
    async def test_empty_material_makes_no_llm_calls(self, monkeypatch):
        """No transcripts and no answers raise before any client is built."""
        factory = MagicMock()
        monkeypatch.setattr(summary_generator, "create_openai_client", factory)

        with pytest.raises(ValueError, match="No content"):
            await generate_summary(
                transcripts=[],
                questions_and_answers=[],
                language="pl",
            )

        factory.assert_not_called()


class TestGenerateSummaryTitleEdgeCases:
    """Edge case tests for title generation."""

    @pytest.mark.asyncio
    async def test_title_truncates_long_titles(self):
        """Test that very long titles are truncated."""
        mock_client = AsyncMock()
        long_title = "A" * 200
        mock_client.chat.completions.create = AsyncMock(
            return_value=MockCompletion(long_title)
        )

        result = await _generate_title(mock_client, "summary", "pl")

        assert len(result) <= 100

    @pytest.mark.asyncio
    async def test_title_handles_quotes(self):
        """Test that quotes are stripped from title."""
        mock_client = AsyncMock()
        mock_client.chat.completions.create = AsyncMock(
            return_value=MockCompletion('"My Life Story"')
        )

        result = await _generate_title(mock_client, "summary", "pl")

        assert '"' not in result
