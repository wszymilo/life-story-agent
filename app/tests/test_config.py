"""Settings guards that keep local test seams out of production."""

import pytest


class TestOpenAIBaseUrlProductionGuard:
    def test_openai_base_url_is_rejected_in_production(self, monkeypatch):
        from config import Settings

        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:4010/v1")

        with pytest.raises(ValueError, match="OPENAI_BASE_URL"):
            Settings()

    def test_openai_base_url_is_allowed_outside_production(self, monkeypatch):
        from config import Settings

        monkeypatch.setenv("ENVIRONMENT", "e2e")
        monkeypatch.setenv("OPENAI_BASE_URL", "http://localhost:4010/v1")

        settings = Settings()

        assert settings.openai_base_url == "http://localhost:4010/v1"
