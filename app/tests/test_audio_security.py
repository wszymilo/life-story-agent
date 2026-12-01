"""Audio is private: served only through authenticated, owner-scoped routes."""

import uuid

import pytest
from fastapi.routing import APIRoute
from httpx import ASGITransport, AsyncClient
from starlette.routing import Mount
from starlette.staticfiles import StaticFiles

AUDIO_PATH = "/api/events/{event_id}/recordings/{recording_id}/audio"


@pytest.fixture
async def client():
    from main import app

    app.dependency_overrides.clear()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as http:
        yield http, app
    app.dependency_overrides.clear()


class TestAudioAuthentication:
    async def test_unauthenticated_audio_request_returns_401(self, client):
        http, _app = client

        resp = await http.get(
            f"/api/events/{uuid.uuid4()}/recordings/{uuid.uuid4()}/audio"
        )

        assert resp.status_code == 401

    async def test_audio_is_served_by_an_authenticated_route(self, client):
        _http, app = client
        from api.deps import get_current_user

        audio_routes = [
            route
            for route in app.routes
            if isinstance(route, APIRoute) and route.path == AUDIO_PATH
        ]

        assert len(audio_routes) == 1
        dependencies = [dep.call for dep in audio_routes[0].dependant.dependencies]
        assert get_current_user in dependencies


class TestNoStaticAudioServing:
    async def test_app_has_no_static_files_mount(self, client):
        _http, app = client

        mounts = [route for route in app.routes if isinstance(route, Mount)]

        assert not any(isinstance(route.app, StaticFiles) for route in mounts)
        assert not any("audio" in route.path for route in mounts)


class TestLocalFilesystemStorage:
    def test_storage_defaults_to_the_docker_volume_path(self):
        from services.storage import STORAGE_ROOT

        assert str(STORAGE_ROOT) == "/data/audio-recordings"

    def test_storage_uses_configured_volume_path(self):
        from pathlib import Path
        from unittest.mock import patch

        from services.storage import StorageService

        with patch("services.storage.get_settings") as settings:
            settings.return_value.audio_storage_path = "/data/audio-recordings"
            service = StorageService()

        assert service.root == Path("/data/audio-recordings")
