"""Launch the fake OpenAI proxy with ``python -m fake_openai``."""

from __future__ import annotations

import uvicorn

from fake_openai.settings import Settings


def main() -> None:
    settings = Settings.from_env()
    uvicorn.run("fake_openai.app:app", host="0.0.0.0", port=settings.port, reload=False)


if __name__ == "__main__":
    main()
