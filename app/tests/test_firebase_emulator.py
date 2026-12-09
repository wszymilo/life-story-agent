"""Tests for the Firebase Admin emulator seam and its production guard."""

import json
from unittest.mock import MagicMock

import pytest


class TestFirebaseEmulatorInit:
    def test_initializes_against_emulator_without_service_account(self, monkeypatch):
        from services import firebase_auth

        monkeypatch.setattr(firebase_auth, "_firebase_app", None)
        fake_app = MagicMock()
        initialize_app = MagicMock(return_value=fake_app)
        monkeypatch.setattr(firebase_auth.firebase_admin, "initialize_app", initialize_app)

        firebase_auth.init_firebase(
            credentials_json=None,
            emulator_host="127.0.0.1:9099",
            project_id="demo-life-story",
        )

        initialize_app.assert_called_once_with(options={"projectId": "demo-life-story"})
        assert firebase_auth._firebase_app is fake_app

    def test_stays_inert_when_nothing_is_configured(self, monkeypatch):
        from services import firebase_auth

        monkeypatch.setattr(firebase_auth, "_firebase_app", None)
        initialize_app = MagicMock()
        monkeypatch.setattr(firebase_auth.firebase_admin, "initialize_app", initialize_app)

        firebase_auth.init_firebase()

        initialize_app.assert_not_called()
        assert firebase_auth._firebase_app is None

    def test_service_account_still_wins_when_credentials_are_provided(self, monkeypatch):
        from services import firebase_auth

        monkeypatch.setattr(firebase_auth, "_firebase_app", None)
        certificate = MagicMock()
        monkeypatch.setattr(firebase_auth.credentials, "Certificate", MagicMock(return_value=certificate))
        initialize_app = MagicMock(return_value=MagicMock())
        monkeypatch.setattr(firebase_auth.firebase_admin, "initialize_app", initialize_app)

        firebase_auth.init_firebase(
            credentials_json=json.dumps({"project_id": "real-project"}),
            emulator_host="127.0.0.1:9099",
            project_id="real-project",
        )

        initialize_app.assert_called_once_with(certificate)


class TestFirebaseEmulatorProductionGuard:
    def test_emulator_host_is_rejected_in_production(self, monkeypatch):
        from config import Settings

        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")

        with pytest.raises(ValueError, match="FIREBASE_AUTH_EMULATOR_HOST"):
            Settings()

    def test_emulator_host_is_allowed_outside_production(self, monkeypatch):
        from config import Settings

        monkeypatch.setenv("ENVIRONMENT", "e2e")
        monkeypatch.setenv("FIREBASE_AUTH_EMULATOR_HOST", "127.0.0.1:9099")

        settings = Settings()

        assert settings.firebase_auth_emulator_host == "127.0.0.1:9099"
