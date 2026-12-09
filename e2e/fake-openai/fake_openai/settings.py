"""Environment-driven configuration for the fake OpenAI proxy."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_MODELS = {
    "chat": "gpt-4o-mini",
    "tts": "gpt-4o-mini-tts",
    "transcription": "whisper-1",
}

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_FIXTURES_DIR = REPO_ROOT / "e2e" / "fixtures" / "openai"


@dataclass
class Settings:
    """Runtime settings for one proxy process."""

    mode: str = "replay"
    fixtures_dir: Path = DEFAULT_FIXTURES_DIR
    api_key: str = ""
    upstream_base_url: str = "https://api.openai.com/v1"
    prompt_version: str = "dev"
    port: int = 4010
    upstream_timeout_seconds: float = 120.0
    models: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_MODELS))

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            mode=os.getenv("FAKE_OPENAI_MODE", "replay"),
            fixtures_dir=Path(os.getenv("FAKE_OPENAI_FIXTURES", str(DEFAULT_FIXTURES_DIR))),
            api_key=os.getenv("OPENAI_API_KEY", ""),
            upstream_base_url=os.getenv("OPENAI_UPSTREAM_BASE_URL", "https://api.openai.com/v1"),
            prompt_version=os.getenv("FAKE_OPENAI_PROMPT_VERSION", "dev"),
            port=int(os.getenv("FAKE_OPENAI_PORT", "4010")),
            upstream_timeout_seconds=float(
                os.getenv("FAKE_OPENAI_UPSTREAM_TIMEOUT_SECONDS", "120")
            ),
            models=dict(DEFAULT_MODELS),
        )

    def models_for(self, requested: dict[str, str] | None) -> dict[str, str]:
        """Merge a partial per-endpoint model override onto the pinned defaults."""
        effective = dict(DEFAULT_MODELS)
        for key, value in (requested or {}).items():
            if key in effective and isinstance(value, str) and value:
                effective[key] = value
        return effective
