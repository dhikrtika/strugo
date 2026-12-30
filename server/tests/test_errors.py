import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


@pytest.mark.parametrize("method, path", [("POST", "/v1/auth/google"), ("GET", "/health")])
@pytest.mark.parametrize("chunked", [False, True])
def test_oversized_body(method, path, chunked):
    body = b'{"id_token":"fake"}'.ljust(128 * 1024 + 1)
    content = iter([body[:-1], body[-1:]]) if chunked else body
    response = client.request(
        method, path, content=content, headers={"Content-Type": "application/json"}
    )

    assert ("content-length" not in response.request.headers) == chunked
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["message"]
    assert "fields" not in error


@pytest.mark.parametrize(
    "body",
    [{}, {"id_token": ""}, {"id_token": "x" * 10001},
     {"id_token": {"private": "fake-google-token"}}],
)
def test_invalid_google_field(body, caplog):
    response = client.post("/v1/auth/google", json=body)

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["message"]
    assert list(error["fields"]) == ["id_token"]
    assert error["fields"]["id_token"]
    assert "fake-google-token" not in response.text + caplog.text


def test_broken_json_has_no_field_or_input(caplog):
    response = client.post(
        "/v1/auth/google",
        content='{"id_token":"fake-google-token",',
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert error["message"]
    assert "fields" not in error
    assert "fake-google-token" not in response.text + caplog.text


@pytest.mark.parametrize(
    "path, status, code",
    [("/missing", 404, "not_found"), ("/v1/auth/google", 405, "method_not_allowed")],
)
def test_routing_errors(path, status, code):
    response = client.get(path)

    assert response.status_code == status
    error = response.json()["error"]
    assert error["code"] == code
    assert error["message"]
    assert "fields" not in error
    if status == 405:
        assert response.headers["allow"] == "POST"


def test_unexpected_error_does_not_reach_server_logs(monkeypatch, caplog):
    async def fail(scope, receive, send):
        raise RuntimeError("fake-google-token fake-session-token private-body")

    route = next(route for route in app.routes if route.path == "/v1/auth/google")
    monkeypatch.setattr(route, "app", fail)
    response = client.post(
        "/v1/auth/google",
        json={"id_token": "fake-google-token", "extra": "private-body"},
        headers={"Authorization": "Bearer fake-session-token"},
    )

    assert response.status_code == 500
    error = response.json()["error"]
    assert error["code"] == "server_error"
    assert error["message"]
    assert "fields" not in error
    assert "Permintaan gagal diproses." in caplog.text
    for secret in ["fake-google-token", "fake-session-token", "private-body"]:
        assert secret not in response.text + caplog.text


def test_unknown_page_message():
    response = client.get("/missing")
    assert response.status_code == 404
    assert response.json() == {"error": {
        "code": "not_found", "message": "Halaman tidak ditemukan.",
    }}
