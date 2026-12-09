"""Writing captured requests, responses, audio, transcripts, and the manifest."""

from __future__ import annotations

import json
import shutil
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fake_openai.matching import endpoint_label, extension_for
from fake_openai.records import RequestRecord


class CaptureSession:
    """Collects one scenario capture and keeps the manifest up to date."""

    def __init__(
        self,
        fixtures_dir: Path,
        scenario: str,
        models: dict[str, str],
        prompt_version: str,
        force_refusal: bool = False,
    ) -> None:
        """Start a fresh capture, replacing any existing scenario folder."""
        self.scenario = scenario
        self.models = dict(models)
        self.prompt_version = prompt_version
        self.force_refusal = force_refusal
        self.root = fixtures_dir / scenario
        if self.root.exists():
            shutil.rmtree(self.root)
        (self.root / "requests").mkdir(parents=True)
        (self.root / "responses").mkdir(parents=True)
        (self.root / "audio").mkdir()
        (self.root / "transcripts").mkdir()

        self.captured_at = (
            datetime.now(UTC).replace(microsecond=0).isoformat().replace("+00:00", "Z")
        )
        self.input: dict[str, str] = {}
        self.calls: list[dict[str, Any]] = []
        self._transcription_count = 0

    def record_request(
        self, endpoint: str, record: RequestRecord
    ) -> tuple[int, str]:
        """Persist one request and return its call index and relative path."""
        index = len(self.calls)
        relative = f"requests/{index:03d}-{endpoint_label(endpoint)}.json"
        self._write_json(self.root / relative, record)
        return index, relative

    def record_response(
        self, index: int, endpoint: str, content: bytes, content_type: str
    ) -> str:
        """Persist one upstream response and return its relative path."""
        extension = extension_for(content_type)
        relative = f"responses/{index:03d}-{endpoint_label(endpoint)}.{extension}"
        (self.root / relative).write_bytes(content)
        return relative

    def record_input_audio(self, data: bytes, filename: str) -> int:
        """Persist uploaded audio and return its transcription index."""
        index = self._transcription_count
        self._transcription_count += 1
        base = "main" if index == 0 else f"{index:03d}"
        suffix = Path(filename or "audio.webm").suffix or ".webm"
        relative = f"audio/{base}{suffix}"
        (self.root / relative).write_bytes(data)
        self.input.setdefault("audio", relative)
        return index

    def record_transcript(self, index: int, text: str) -> str:
        """Persist a transcription result and return its relative path."""
        base = "main" if index == 0 else f"{index:03d}"
        relative = f"transcripts/{base}.txt"
        (self.root / relative).write_text(text, encoding="utf-8")
        self.input.setdefault("transcript", relative)
        return relative

    def add_call(
        self,
        index: int,
        endpoint: str,
        request: str,
        response: str,
        response_content_type: str,
        stream: bool,
        status_code: int = 200,
    ) -> None:
        """Append one completed call to the manifest and rewrite it."""
        self.calls.append(
            {
                "index": index,
                "endpoint": endpoint,
                "request": request,
                "response": response,
                "response_content_type": response_content_type,
                "stream": stream,
                "status_code": status_code,
            }
        )
        self.write_manifest()

    def write_manifest(self) -> None:
        """Write the current manifest with models, input refs, and calls."""
        manifest = {
            "scenario": self.scenario,
            "models": self.models,
            "prompt_version": self.prompt_version,
            "captured_at": self.captured_at,
            "input": self.input,
            "calls": self.calls,
        }
        self._write_json(self.root / "manifest.json", manifest)

    @staticmethod
    def _write_json(path: Path, value: Any) -> None:
        path.write_text(
            json.dumps(value, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
        )
