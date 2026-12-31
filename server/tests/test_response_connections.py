from unittest.mock import AsyncMock
from uuid import uuid4

import anyio
from fastapi.testclient import TestClient

import main
from database import engine
from test_expenses import EXAMPLE, headers


def test_connections_released_before_sending(headers, monkeypatch, observer):
    monkeypatch.setattr(main, "verify_google_token", AsyncMock(return_value="user-b"))
    monkeypatch.setattr(main, "read_limit", main.ReadLimit())
    monkeypatch.setattr(main, "feedback_limit", main.ReadLimit(per_minute=10))
    covered = set()

    async def slow_client(scope, receive, send):
        counts = []

        async def watch(message):
            # Keep each send pending while checking the pool, including the headers.
            await anyio.sleep(0)
            counts.append(engine.pool.checkedout())
            await send(message)

        await main.app(scope, receive, watch)
        covered.add((scope["method"], scope["route"].path))
        assert counts and set(counts) == {0}, (scope["method"], scope["path"], counts)

    client = TestClient(slow_client)

    def check(method, path, status, body=None, auth=headers):
        response = client.request(method, path, headers=auth, json=body)
        assert response.status_code == status
        return response

    receipt = {
        "today": "2026-12-28", "text": "Pembayaran QRIS Lunas\nTotal Rp25.000",
        "request_id": str(uuid4()),
    }
    login = check("POST", "/v1/auth/google", 200, {"id_token": "fake"}, auth={})
    check("DELETE", "/v1/account", 204, auth={"Authorization": "Bearer " + login.json()["token"]})
    check("POST", "/v1/feedback", 201, {"request_id": str(uuid4()), "rating": 5}, auth={})
    check("POST", "/v1/receipts/read", 200, receipt, auth={})
    first = check("POST", "/v1/receipts", 201, receipt)
    assert check("POST", "/v1/receipts", 201, receipt).json() == first.json()
    check("POST", "/v1/receipts", 409, {**receipt, "request_id": str(uuid4())})
    check("POST", "/v1/receipts", 422, {**receipt, "request_id": str(uuid4()), "text": "?"})

    saved = check("POST", "/v1/expenses", 201, EXAMPLE)
    assert check("POST", "/v1/expenses", 201, EXAMPLE).json() == saved.json()
    path = "/v1/expenses/" + saved.json()["id"]
    check("PATCH", path, 200, {"amount": 10000})
    check("GET", "/v1/expenses?month=2026-12", 200)
    check("PUT", "/v1/budgets/2026-12", 200, {"amount": 50000})
    check("GET", "/v1/summary?month=2026-12", 200)
    check("GET", "/v1/summary?month=2026-12", 401, auth={"Authorization": "Bearer invalid"})
    check("GET", "/v1/summary", 422)

    with observer:
        # A separate reader lets the DELETE run but prevents COMMIT.
        observer.execute("BEGIN")
        observer.execute("SELECT count(*) FROM expenses").fetchone()
        check("DELETE", path, 500)
    check("DELETE", path, 204)
    check("DELETE", path, 404)
    check("PATCH", path, 404, {"amount": 10000})
    check("DELETE", "/v1/auth/session", 204)

    assert covered == {
        (method, route.path)
        for route in main.app.routes if route.path.startswith("/v1/")
        for method in route.methods
    }
