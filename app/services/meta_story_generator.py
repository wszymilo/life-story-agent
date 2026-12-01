"""Meta-story generation service.

Generates a combined story from multiple selected events using the same
Generator-Reviewer loop and retry cap as Captured Stories.
"""

import re
import time
from datetime import date
from typing import Optional

from api.langfuse_config import report_generation_usage
from api.logging_config import get_logger
from langfuse import observe
from config import get_settings
from openai import AsyncOpenAI
from services.narrative_errors import NarrativeUngroundedError
from services.summary_generator import (
    MAX_RETRIES,
    NEUTRAL_TITLES,
    _generate_summary_with_feedback,
    _validate_grounding,
)
from utils.date_parser import parse_date

settings = get_settings()
logger = get_logger()

YEAR_PATTERN = re.compile(r"\b(19\d{2}|20\d{2})\b")


def _extract_usage(response) -> dict | None:
    """Extract token usage from OpenAI response."""
    if hasattr(response, "usage") and response.usage:
        return {
            "prompt_tokens": response.usage.prompt_tokens,
            "completion_tokens": response.usage.completion_tokens,
            "total_tokens": response.usage.total_tokens,
        }
    return None


def _chronological_sources(sources: list[dict]) -> list[dict]:
    """Order sources oldest first; undated sources go last."""

    def sort_key(source: dict) -> tuple[bool, date]:
        parsed = parse_date(str(source.get("date") or ""))
        return (parsed is None, parsed or date.max)

    return sorted(sources, key=sort_key)


def _source_texts(sources: list[dict]) -> list[str]:
    """Return verbatim source text in reading order."""
    texts: list[str] = []
    for source in _chronological_sources(sources):
        for key in ("title", "summary", "date"):
            value = str(source.get(key) or "").strip()
            if value:
                texts.append(value)
        for transcript in source.get("transcripts", []):
            if transcript and str(transcript).strip():
                texts.append(str(transcript).strip())
    return texts


def _derive_suggested_title(sources: list[dict], language: str) -> str:
    """Derive a Title from the source material, never from a refused draft."""
    ordered = _chronological_sources(sources)
    for source in ordered:
        title = str(source.get("title") or "").strip()
        if title:
            return title[:80]
    for source in ordered:
        candidates = [source.get("summary"), *source.get("transcripts", [])]
        for text in candidates:
            if text and str(text).strip():
                excerpt = " ".join(str(text).split()[:8]).strip(" .,!?:;-\"'")
                if excerpt:
                    return excerpt[:80]
    return NEUTRAL_TITLES.get(language, NEUTRAL_TITLES["en"])


def _derive_suggested_time_anchor(sources: list[dict]) -> Optional[date]:
    """Derive the earliest Time Anchor found in the source material."""
    years: list[date] = []
    for text in _source_texts(sources):
        for match in YEAR_PATTERN.finditer(text):
            parsed = parse_date(match.group(1))
            if parsed:
                years.append(parsed)
    return min(years) if years else None


def _build_content(sources: list[dict]) -> str:
    """Render the source material sent to the generator."""
    parts: list[str] = []
    for index, source in enumerate(sources):
        title = source.get("title") or f"Story {index + 1}"
        time_info = source.get("date") or ""
        parts.append(f"--- Story {index + 1}: {title} ({time_info}) ---")

        if source.get("summary"):
            parts.append(f"Summary: {source['summary']}")

        transcripts = source.get("transcripts", [])
        if transcripts:
            parts.append("Transcripts:")
            for transcript in transcripts:
                parts.append(str(transcript))

        parts.append("")

    return "\n\n".join(parts)


@observe(capture_input=False, capture_output=False)
async def generate_meta_story(
    sources: list[dict],
    language: str = "pl",
) -> dict:
    """Generate a grounded meta-story from multiple event sources.

    Runs an initial generator, a grounding reviewer, and at most two feedback
    retries. If the draft is still ungrounded after the cap, raises
    NarrativeUngroundedError with metadata only, never prose.

    Args:
        sources: List of source dicts with title, summary, date, transcripts
        language: Language code (default: pl)

    Returns:
        Dict with title and summary
    """
    if not settings.openai_api_key:
        raise ValueError("OPENAI_API_KEY not configured")

    if len(sources) < 2:
        raise ValueError("At least 2 sources required")

    if len(sources) > settings.max_meta_story_select:
        raise ValueError(f"Maximum {settings.max_meta_story_select} sources allowed")

    start_time = time.perf_counter()
    source_count = len(sources)

    logger.info(
        "meta_story_started",
        source_count=source_count,
        language=language,
    )

    full_content = _build_content(sources)
    client = AsyncOpenAI(api_key=settings.openai_api_key)

    summary = await _generate_meta_narrative(client, full_content, language)
    is_grounded, feedback = await _validate_grounding(
        client, summary, full_content, language
    )

    retry_count = 0
    for _ in range(MAX_RETRIES):
        if is_grounded:
            break

        retry_count += 1
        logger.info(
            "meta_story_regeneration",
            retry_count=retry_count,
            max_retries=MAX_RETRIES,
        )

        summary = await _generate_summary_with_feedback(
            client, full_content, summary, feedback, language
        )
        is_grounded, feedback = await _validate_grounding(
            client, summary, full_content, language
        )

    if not is_grounded:
        logger.info(
            "meta_story_refused",
            attempts=retry_count + 1,
            retries=retry_count,
            source_count=source_count,
        )
        raise NarrativeUngroundedError(
            attempts=retry_count + 1,
            retries=retry_count,
            transcripts=0,
            answers=0,
            reason="grounding_failed",
            suggested_title=_derive_suggested_title(sources, language),
            suggested_time_anchor=_derive_suggested_time_anchor(sources),
            sources=source_count,
        )

    title = await _generate_meta_title(client, summary, language)

    duration_ms = (time.perf_counter() - start_time) * 1000

    logger.info(
        "meta_story_completed",
        duration_ms=round(duration_ms, 2),
        source_count=source_count,
        summary_length=len(summary),
        was_retried=retry_count > 0,
    )

    return {
        "title": title,
        "summary": summary,
    }


@observe(as_type="generation", capture_input=False, capture_output=False)
async def _generate_meta_narrative(
    client: AsyncOpenAI,
    content: str,
    language: str,
) -> str:
    """Generator: combine the source stories into one narrative."""

    system_prompt = f"""You are a life story writer. Your task is to create a 
cohesive, flowing narrative that combines multiple short stories into one 
comprehensive life story.

Guidelines:
- CRITICAL: The stories are presented in CHRONOLOGICAL ORDER (oldest to newest).
  You MUST maintain this exact order in your final narrative.
- Each story has a date provided - use these dates to anchor the timeline naturally
- Weave the stories into ONE continuous narrative with smooth transitions between time periods
- Use temporal markers like "In [year]", "Later", "After that", "Years later", etc.
- Use first-person narrative voice
- Preserve key details, emotions, and memories from each source
- Output in {language} language

The output should be a single cohesive story, NOT separate summaries of each story."""

    try:
        response = await client.chat.completions.create(
            model=settings.openai_model,
            messages=[
                {"role": "system", "content": system_prompt},
                {
                    "role": "user",
                    "content": f"Create a combined life story from these stories:\n\n{content}",
                },
            ],
            max_tokens=4000,
            temperature=0.7,
        )

        summary = response.choices[0].message.content or ""

        usage = _extract_usage(response)
        report_generation_usage(model=settings.openai_model, usage=usage)

        return summary
    except Exception as e:
        raise RuntimeError(f"Meta-story summary generation failed: {str(e)}")


@observe(as_type="generation", capture_input=False, capture_output=False)
async def _generate_meta_title(
    client: AsyncOpenAI,
    summary: str,
    language: str,
) -> str:
    """Generate a short title for the grounded meta-story."""

    title_system_prompt = f"""You are a title generator. Create a short, descriptive 
title (max 100 chars) for this life story in {language}."""

    try:
        response = await client.chat.completions.create(
            model=settings.openai_model,
            messages=[
                {"role": "system", "content": title_system_prompt},
                {
                    "role": "user",
                    "content": f"Generate a title for this story:\n\n{summary}",
                },
            ],
            max_tokens=50,
            temperature=0.5,
        )

        title = response.choices[0].message.content or "My Life Story"
        title = title.strip().strip('"').strip("'")[:100]

        usage = _extract_usage(response)
        report_generation_usage(model=settings.openai_model, usage=usage)

        return title
    except Exception:
        return "My Life Story"
