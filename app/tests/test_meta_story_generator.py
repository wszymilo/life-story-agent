"""Tests for meta story generator service."""

import re
from datetime import date
from pathlib import Path
from types import SimpleNamespace

import pytest

from services import meta_story_generator
from services.narrative_errors import NarrativeUngroundedError
from tests.fakes.fake_llm import FakeLLMService


class FakeCompletion:
    def __init__(self, content: str):
        self.choices = [SimpleNamespace(message=SimpleNamespace(content=content))]


class FakeMetaClient:
    """Deterministic OpenAI client that returns prose for every call."""

    def __init__(self, prose: str):
        self._prose = prose
        self.chat = SimpleNamespace(
            completions=SimpleNamespace(create=self._create)
        )
        self.beta = SimpleNamespace(
            chat=SimpleNamespace(
                completions=SimpleNamespace(parse=self._parse)
            )
        )

    async def _create(self, **kwargs):
        return FakeCompletion(self._prose)

    async def _parse(self, **kwargs):
        return FakeParsedCompletion(True, "")


class TestMetaStoryProse:
    @pytest.mark.asyncio
    async def test_prose_contains_no_sources_block(self, monkeypatch):
        client = FakeMetaClient("A seamless life narrative.")
        monkeypatch.setattr(
            meta_story_generator, "create_openai_client", lambda api_key: client
        )

        result = await meta_story_generator.generate_meta_story(
            sources=[
                {"title": "Warsaw", "summary": "Childhood", "date": "1950", "transcripts": []},
                {"title": "Krakow", "summary": "Youth", "date": "1970", "transcripts": []},
            ],
        )

        assert result["summary"] == "A seamless life narrative."
        assert "## Sources" not in result["summary"]
        assert "Warsaw" not in result["summary"]


class TestMetaStoryGenerator:
    """Tests for meta story generation."""

    @pytest.mark.asyncio
    async def test_validates_minimum_sources(self):
        """Test that at least 2 sources are required."""
        from services.meta_story_generator import generate_meta_story

        with pytest.raises(ValueError, match="At least 2 sources required"):
            await generate_meta_story(
                sources=[{"title": "Story 1", "summary": "", "date": "", "transcripts": []}],
            )

    @pytest.mark.asyncio
    async def test_validates_maximum_sources(self):
        """Test that maximum sources limit is enforced."""
        from services.meta_story_generator import generate_meta_story

        with pytest.raises(ValueError, match="Maximum"):
            await generate_meta_story(
                sources=[{"title": f"Story {i}", "summary": "", "date": "", "transcripts": []} for i in range(15)],
            )


class TestMetaStoryGeneratorWithFakeLLM:
    """Tests using FakeLLMService for meta story generation logic."""

    def test_fake_llm_generates_meta_story_theme(self):
        """Test that fake LLM can generate meta story themed responses."""
        fake_llm = FakeLLMService()
        
        fake_llm.program_response(
            "life story",
            "A journey through time spanning decades of memories."
        )
        
        response = fake_llm.complete("Generate a meta story theme for my life")
        
        assert isinstance(response.content, str)
        assert len(response.content) > 0

    def test_fake_llm_handles_multiple_events(self):
        """Test that fake LLM can process multiple event contexts."""
        fake_llm = FakeLLMService()
        
        prompt_with_events = """
        Events:
        1. Childhood in Warsaw - 1960s
        2. Moving to Krakow - 1975
        3. Starting family - 1985
        
        Generate a meta story theme connecting these events.
        """
        
        fake_llm.program_response("Warsaw", "Eastern European roots")
        fake_llm.program_response("Krakow", "Building a new life")
        
        response = fake_llm.complete(prompt_with_events)
        
        assert isinstance(response.content, str)
        assert len(response.content) > 0

    def test_fake_llm_tracks_meta_story_calls(self):
        """Test that fake tracks calls for meta story generation."""
        fake_llm = FakeLLMService()
        
        fake_llm.complete("First meta story prompt")
        fake_llm.complete("Second meta story prompt")
        
        calls = fake_llm.get_calls()
        assert len(calls) == 2

    def test_fake_llm_generates_narrative_flow(self):
        """Test that fake can generate flowing narrative."""
        fake_llm = FakeLLMService()
        
        fake_llm.program_response("timeline", "From childhood memories to present day")
        fake_llm.program_response("journey", "A continuous narrative spanning decades")
        
        response = fake_llm.complete("Create a timeline-based narrative of my life")
        
        assert isinstance(response.content, str)
        assert len(response.content) > 0

    def test_fake_llm_handles_diverse_events(self):
        """Test that fake handles diverse life events."""
        fake_llm = FakeLLMService()
        
        events = [
            "childhood",
            "marriage", 
            "career",
            "retirement"
        ]
        
        for event in events:
            fake_llm.program_response(event, f"Chapter about {event}")
        
        for event in events:
            response = fake_llm.complete(f"Tell me about {event}")
            assert event in response.content.lower()


# ---------------------------------------------------------------------------
# Meta-story Generator-Reviewer contract
# ---------------------------------------------------------------------------


class FakeParsedResult:
    def __init__(self, is_grounded: bool, reason: str = ""):
        self.is_grounded = is_grounded
        self.reason = reason


class FakeParsedCompletion:
    def __init__(self, is_grounded: bool, reason: str = ""):
        message = SimpleNamespace(parsed=FakeParsedResult(is_grounded, reason))
        self.choices = [SimpleNamespace(message=message)]


class FakeReviewClient:
    """Deterministic OpenAI client recording each step in call order."""

    def __init__(
        self,
        review_verdicts: list[tuple[bool, str]],
        summary_texts: list[str],
        title: str = "Combined Life",
    ):
        self.calls: list[tuple[str, list[dict]]] = []
        self._review_verdicts = list(review_verdicts)
        self._summary_texts = list(summary_texts)
        self._title = title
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
            return FakeCompletion(self._title)
        return FakeCompletion(self._summary_texts.pop(0))

    async def _parse(self, **kwargs):
        self.calls.append(("reviewer", kwargs["messages"]))
        is_grounded, reason = self._review_verdicts.pop(0)
        return FakeParsedCompletion(is_grounded, reason)

    def labels(self) -> list[str]:
        return [label for label, _ in self.calls]

    def system_prompts(self, label: str) -> list[str]:
        return [
            messages[0]["content"]
            for call_label, messages in self.calls
            if call_label == label
        ]


def _classify(system_prompt: str) -> str:
    if "previous summary you generated" in system_prompt:
        return "regenerator"
    if "life story writer" in system_prompt:
        return "generator"
    if "title generator" in system_prompt:
        return "title"
    raise AssertionError(f"Unrecognised system prompt: {system_prompt[:60]}")


def _install(monkeypatch, client: FakeReviewClient) -> None:
    monkeypatch.setattr(meta_story_generator, "create_openai_client", lambda api_key: client)


def _sources() -> list[dict]:
    return [
        {
            "title": "Childhood on the Farm",
            "summary": "I grew up on a farm.",
            "date": "1948",
            "transcripts": ["We lived near Krakow."],
        },
        {
            "title": "Moving to the City",
            "summary": "I moved to Warsaw.",
            "date": "1965",
            "transcripts": ["The city was loud."],
        },
    ]


class TestMetaGeneratorReviewer:
    @pytest.mark.asyncio
    async def test_grounded_draft_runs_generator_reviewer_then_title(
        self, monkeypatch
    ):
        client = FakeReviewClient(
            review_verdicts=[(True, "")],
            summary_texts=["A grounded combined narrative."],
        )
        _install(monkeypatch, client)

        result = await meta_story_generator.generate_meta_story(
            sources=_sources(), language="pl"
        )

        assert client.labels() == ["generator", "reviewer", "title"]
        assert result["summary"] == "A grounded combined narrative."
        assert result["title"] == "Combined Life"

    @pytest.mark.asyncio
    async def test_reviewer_prompt_covers_all_four_categories(self, monkeypatch):
        client = FakeReviewClient(
            review_verdicts=[(True, "")],
            summary_texts=["A grounded combined narrative."],
        )
        _install(monkeypatch, client)

        await meta_story_generator.generate_meta_story(
            sources=_sources(), language="pl"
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
        client = FakeReviewClient(
            review_verdicts=[
                (False, "The city in 1965 is invented."),
                (True, ""),
            ],
            summary_texts=["First draft.", "Corrected draft."],
        )
        _install(monkeypatch, client)

        result = await meta_story_generator.generate_meta_story(
            sources=_sources(), language="pl"
        )

        assert client.labels() == [
            "generator",
            "reviewer",
            "regenerator",
            "reviewer",
            "title",
        ]
        assert "The city in 1965 is invented." in client.system_prompts(
            "regenerator"
        )[0]
        assert client.labels().count("reviewer") == 2
        assert result["summary"] == "Corrected draft."

    @pytest.mark.asyncio
    async def test_all_failing_sequence_refuses_after_cap(self, monkeypatch):
        client = FakeReviewClient(
            review_verdicts=[
                (False, "Still not grounded."),
                (False, "Still not grounded."),
                (False, "Still not grounded."),
            ],
            summary_texts=["Draft one.", "Draft two.", "Draft three."],
        )
        _install(monkeypatch, client)

        with pytest.raises(NarrativeUngroundedError) as excinfo:
            await meta_story_generator.generate_meta_story(
                sources=_sources(), language="pl"
            )

        error = excinfo.value
        labels = client.labels()
        assert labels.count("generator") == 1
        assert labels.count("regenerator") == 2
        assert labels.count("reviewer") == 3
        assert "title" not in labels

        assert error.attempts == 3
        assert error.retries == 2
        assert error.material == {"sources": 2}
        assert error.reason == "grounding_failed"
        assert error.suggested_title.startswith("Childhood")
        assert "Draft" not in error.suggested_title
        assert error.suggested_time_anchor == date(1948, 1, 1)

    @pytest.mark.asyncio
    async def test_refusal_message_contains_no_prose(self, monkeypatch):
        client = FakeReviewClient(
            review_verdicts=[(False, ""), (False, ""), (False, "")],
            summary_texts=["Secret draft one.", "Secret draft two.", "Secret draft three."],
        )
        _install(monkeypatch, client)

        with pytest.raises(NarrativeUngroundedError) as excinfo:
            await meta_story_generator.generate_meta_story(
                sources=_sources(), language="pl"
            )

        message = str(excinfo.value)
        assert "Secret draft" not in message
        assert "Krakow" not in message

    def test_text_bearing_decorators_disable_io_capture(self):
        source = Path(meta_story_generator.__file__).read_text(encoding="utf-8")
        decorators = re.findall(r"@observe\([^)]*\)", source)
        assert decorators
        for decorator in decorators:
            assert "capture_input=False" in decorator
            assert "capture_output=False" in decorator
