from unittest.mock import MagicMock, patch

import pytest
from fastapi import HTTPException, Request, status


class TestGetCurrentUser:
    @pytest.mark.asyncio
    async def test_missing_authorization_returns_401(self):
        from api.deps import get_current_user

        mock_request = MagicMock(spec=Request)

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(mock_request, authorization=None)

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED
        assert "Authorization header missing" in exc_info.value.detail

    @pytest.mark.asyncio
    async def test_invalid_format_returns_401(self):
        from api.deps import get_current_user

        mock_request = MagicMock(spec=Request)

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(mock_request, authorization="InvalidToken")

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED
        assert "Invalid authorization header format" in exc_info.value.detail

    @pytest.mark.asyncio
    async def test_without_bearer_prefix_returns_401(self):
        from api.deps import get_current_user

        mock_request = MagicMock(spec=Request)

        with pytest.raises(HTTPException) as exc_info:
            await get_current_user(mock_request, authorization="SomeToken")

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED
        assert "Invalid authorization header format" in exc_info.value.detail


class TestVerifyFirebaseToken:
    def test_invalid_token_returns_401(self):
        from firebase_admin import auth as firebase_auth_sdk
        from services import firebase_auth

        with (
            patch.object(firebase_auth, "_firebase_app", MagicMock()),
            patch.object(
                firebase_auth.auth,
                "verify_id_token",
                side_effect=firebase_auth_sdk.InvalidIdTokenError("malformed"),
            ),
        ):
            with pytest.raises(HTTPException) as exc_info:
                firebase_auth.verify_firebase_token("bad-token")

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED
        assert exc_info.value.detail == "Invalid token"

    def test_expired_token_returns_401(self):
        from firebase_admin import auth as firebase_auth_sdk
        from services import firebase_auth

        with (
            patch.object(firebase_auth, "_firebase_app", MagicMock()),
            patch.object(
                firebase_auth.auth,
                "verify_id_token",
                side_effect=firebase_auth_sdk.ExpiredIdTokenError(
                    "expired", cause=None
                ),
            ),
        ):
            with pytest.raises(HTTPException) as exc_info:
                firebase_auth.verify_firebase_token("expired-token")

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED
        assert exc_info.value.detail == "Token has expired"

    def test_uninitialized_firebase_returns_401(self):
        from services import firebase_auth

        with patch.object(firebase_auth, "_firebase_app", None):
            with pytest.raises(HTTPException) as exc_info:
                firebase_auth.verify_firebase_token("any-token")

        assert exc_info.value.status_code == status.HTTP_401_UNAUTHORIZED


class TestEventsRoutesRequireAuth:
    """The events routes must reject unauthenticated and bad-token requests."""

    @pytest.fixture
    async def client(self):
        from httpx import ASGITransport, AsyncClient

        from main import app

        app.dependency_overrides.clear()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as http:
            yield http, app

    async def test_missing_token_returns_401(self, client):
        http, _app = client

        resp = await http.get("/api/events")

        assert resp.status_code == 401

    async def test_invalid_token_returns_401(self, client):
        http, _app = client

        with patch(
            "api.deps.verify_firebase_token",
            side_effect=HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token"
            ),
        ):
            resp = await http.get(
                "/api/events", headers={"Authorization": "Bearer bad-token"}
            )

        assert resp.status_code == 401

    async def test_expired_token_returns_401(self, client):
        http, _app = client

        with patch(
            "api.deps.verify_firebase_token",
            side_effect=HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED, detail="Token has expired"
            ),
        ):
            resp = await http.get(
                "/api/events", headers={"Authorization": "Bearer expired-token"}
            )

        assert resp.status_code == 401

    async def test_every_event_route_depends_on_current_user(self, client):
        from fastapi.routing import APIRoute

        from api.deps import get_current_user

        _http, app = client
        event_routes = [
            route
            for route in app.routes
            if isinstance(route, APIRoute) and route.path.startswith("/api/events")
        ]

        assert event_routes
        for route in event_routes:
            dependencies = [dep.call for dep in route.dependant.dependencies]
            assert get_current_user in dependencies, route.path
