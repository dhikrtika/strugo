from uuid import uuid4

import anyio
import httpx
import pytest

from auth import create_session, get_or_create_user
from database import engine
from main import app

SUMMARY = "/v1/summary?month=2026-12"


def login(db, sub):
    session = create_session(db, get_or_create_user(db, sub))
    return {"Authorization": "Bearer " + session["token"]}


def expense():
    return {
        "request_id": str(uuid4()), "amount": 15000,
        "merchant": "Fotokopi Kampus", "spent_on": "2026-12-28",
    }


@pytest.mark.parametrize("kind", ["read", "edit", "save"])
def test_busy_user_does_not_block_others(db, monkeypatch, kind):
    # Fail quickly instead of after the default 30 seconds when connections run out.
    monkeypatch.setattr(engine.pool, "_timeout", 3)
    busy, other = login(db, "user-a"), login(db, "user-b")
    statuses = []

    async def run():
        transport = httpx.ASGITransport(app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            saved = await client.post("/v1/expenses", headers=busy, json=expense())
            path = "/v1/expenses/" + saved.json()["id"]

            async def send(number):
                if kind == "read":
                    response = await client.get(SUMMARY, headers=busy)
                elif kind == "edit":
                    response = await client.patch(
                        path, headers=busy, json={"amount": number + 1}
                    )
                else:
                    response = await client.post("/v1/expenses", headers=busy, json=expense())
                statuses.append(response.status_code)

            async with anyio.create_task_group() as group:
                for number in range(150):
                    group.start_soon(send, number)
                await anyio.sleep(0)
                start = anyio.current_time()
                response = await client.get(SUMMARY, headers=other)
                waited = anyio.current_time() - start

            assert response.status_code == 200
            assert waited < 3
            listed = await client.get("/v1/expenses?month=2026-12", headers=busy)
            assert len(listed.json()["expenses"]) == (151 if kind == "save" else 1)

    anyio.run(run)
    assert statuses == [201 if kind == "save" else 200] * 150


def test_list_reply_does_not_hold_a_connection(db):
    # A client can read a long list slowly, so the connection must be free by then.
    headers = login(db, "user-a")
    held = []

    async def watched(scope, receive, send):
        async def watch(message):
            held.append(engine.pool.checkedout())
            await send(message)

        await app(scope, receive, watch)

    async def run():
        transport = httpx.ASGITransport(watched)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.post("/v1/expenses", headers=headers, json=expense())).is_success
            held.clear()
            response = await client.get("/v1/expenses?month=2026-12", headers=headers)
            assert len(response.json()["expenses"]) == 1

    anyio.run(run)
    assert held and set(held) == {0}
