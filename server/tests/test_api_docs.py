from runpy import run_module

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

import config
from main import app


@pytest.mark.parametrize("value", [None, "false"])
def test_docs_hidden(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("API_DOCS")
    else:
        monkeypatch.setenv("API_DOCS", value)
    monkeypatch.setattr(config, "settings", config.Settings(_env_file=None))
    hidden = run_module("main")["app"]
    client = TestClient(hidden)

    for path in ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"):
        for url in (path, path + "/"):
            response = client.get(url, follow_redirects=False)
            assert response.status_code == 404, url
            assert response.json() == {
                "error": {"code": "not_found", "message": "Halaman tidak ditemukan."}
            }
            head = client.head(url, follow_redirects=False)
            assert head.status_code == 404, url
            assert head.headers == response.headers
            assert head.content == b""

    assert client.get("/health").json() == {"status": "ok"}
    assert hidden.openapi() == app.openapi()


def test_docs_enabled():
    client = TestClient(app)
    assert client.get("/docs").status_code == 200
    response = client.get("/openapi.json")
    assert response.status_code == 200
    assert response.json() == app.openapi()


def test_invalid_api_docs(monkeypatch):
    monkeypatch.setenv("API_DOCS", "maybe")
    with pytest.raises(ValidationError, match="api_docs") as error:
        config.Settings(_env_file=None)
    assert "maybe" not in str(error.value)
    assert config.settings.google_client_id not in str(error.value)
