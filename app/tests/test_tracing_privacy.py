"""Regression tests pinning Langfuse text capture off for text-bearing services."""

import re
from pathlib import Path

import pytest

from services import (
    interview_agent,
    meta_story_generator,
    summary_generator,
    transcription,
    tts,
)

TEXT_BEARING_MODULES = [
    summary_generator,
    meta_story_generator,
    transcription,
    interview_agent,
    tts,
]


@pytest.mark.parametrize("module", TEXT_BEARING_MODULES, ids=lambda m: m.__name__)
def test_text_bearing_decorators_disable_io_capture(module):
    source = Path(module.__file__).read_text(encoding="utf-8")
    decorators = re.findall(r"@observe\([^)]*\)", source)

    assert decorators
    for decorator in decorators:
        assert "capture_input=False" in decorator
        assert "capture_output=False" in decorator
