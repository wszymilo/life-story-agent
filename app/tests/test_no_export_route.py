"""Static guard: export runs in the browser, so no backend export route exists."""

from main import app


def test_app_routes_have_no_export_endpoint():
    export_paths = [route.path for route in app.routes if "export" in route.path.lower()]

    assert export_paths == []


def test_openapi_paths_have_no_export_endpoint():
    paths = app.openapi()["paths"]

    assert [path for path in paths if "export" in path.lower()] == []
