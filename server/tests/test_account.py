import logging
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from threading import Barrier, Event
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, inspect, select
from sqlalchemy.exc import SQLAlchemyError

import main
from auth import hash_token
from database import engine
from models import Budget, Expense, Feedback, LoginSession, User, utc_now
from test_expenses import EXAMPLE, login, save

client = TestClient(main.app)
ACCOUNT = "/v1/account"
SUMMARY = "/v1/summary?month=2026-12"
BUDGET = "/v1/budgets/2026-12"


def snapshot():
    with engine.connect() as connection:
        return {
            model: set(connection.execute(select(model.__table__)))
            for model in (User, LoginSession, Expense, Budget, Feedback)
        }


def populate(db, sub):
    headers = login(db, sub)
    assert save(headers).status_code == 201
    assert client.put(BUDGET, headers=headers, json={"amount": 25000}).status_code == 200
    return headers


def invalid(response):
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "invalid_session"


def test_account_tables(db):
    schema = inspect(engine)
    owned = {
        table for table in schema.get_table_names()
        if any(column["name"] == "user_id" for column in schema.get_columns(table))
    }
    assert owned == {"login_sessions", "expenses", "budgets"}, (
        "Add each new table with a user_id column to account deletion."
    )


def test_delete_only_own_account(db):
    other = populate(db, "other")
    other_id = db.scalar(select(User.id))
    db.add(Feedback(request_id=uuid4(), rating=5, text="Contoh 🌱"))
    db.commit()
    keep = snapshot()
    first = populate(db, "owner")
    second = login(db, "owner")
    db.add(LoginSession(user_id=db.scalar(select(User.id).where(User.google_sub == "owner")),
                        token_hash=hash_token("old"), expires_at=utc_now() - timedelta(days=1)))
    db.commit()

    response = client.request("DELETE", ACCOUNT, headers=first,
                              params={"user_id": other_id}, json={"user_id": other_id})
    assert response.status_code == 204
    assert response.content == b""
    assert snapshot() == keep
    for headers in (first, second):
        invalid(client.get(SUMMARY, headers=headers))
        invalid(client.delete(ACCOUNT, headers=headers))
    assert client.get(SUMMARY, headers=other).status_code == 200
    assert snapshot() == keep


def test_delete_requires_one_valid_session(db):
    first = populate(db, "owner")
    second = login(db, "other")
    db.add(LoginSession(user_id=db.scalar(select(User.id).where(User.google_sub == "owner")),
                        token_hash=hash_token("expired"), expires_at=utc_now() - timedelta(days=1)))
    db.commit()
    before = snapshot()
    for headers in ({}, {"Authorization": "Bearer wrong"}, {"Authorization": "Bearer expired"},
                    [*first.items(), *second.items()]):
        invalid(client.delete(ACCOUNT, headers=headers))
        assert snapshot() == before


@contextmanager
def listen(name, callback):
    event.listen(engine, name, callback)
    try:
        yield
    finally:
        event.remove(engine, name, callback)


@pytest.mark.parametrize("step", ["login_sessions", "expenses", "budgets", "users", "commit"])
def test_delete_rolls_back(db, step, caplog):
    headers = populate(db, "private-sub")
    before = snapshot()

    def fail(connection, cursor=None, sql="", *args):
        if step == "commit" or sql.startswith("DELETE FROM " + step):
            raise SQLAlchemyError(headers["Authorization"] + " private-sub")

    with listen("commit" if step == "commit" else "before_cursor_execute", fail):
        response = client.delete(ACCOUNT, headers=headers)
    assert response.status_code == 500
    assert response.json() == {"error": {
        "code": "server_error", "message": "Ada masalah di server. Coba lagi nanti.",
    }}
    assert "private-sub" not in caplog.text
    assert headers["Authorization"] not in caplog.text
    assert engine.pool.checkedout() == 0
    assert snapshot() == before
    assert client.get(SUMMARY, headers=headers).status_code == 200


def test_account_access_log_privacy():
    logger = logging.getLogger("uvicorn.access")
    record = logger.makeRecord(
        logger.name, logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
        ("192.0.2.1:1234", "DELETE", "/v1/%61ccount?user_id=1", "1.1", 204), None,
    )
    assert not logger.filter(record)


def is_lock(sql):
    return sql == "BEGIN IMMEDIATE" or sql.endswith("FOR UPDATE")


def test_two_deletes(db):
    headers = populate(db, "owner")
    ready = Barrier(2, timeout=5)

    def wait(conn, cursor, sql, *args):
        if is_lock(sql):
            ready.wait()

    with listen("before_cursor_execute", wait), ThreadPoolExecutor(2) as pool:
        responses = list(pool.map(lambda h: client.delete(ACCOUNT, headers=h), [headers] * 2))
    assert sorted(r.status_code for r in responses) == [204, 401]
    assert not any(snapshot().values())


def test_account_contract():
    operation = main.app.openapi()["paths"][ACCOUNT]["delete"]
    assert operation["security"] == [{"HTTPBearer": []}]
    assert "requestBody" not in operation
    assert "parameters" not in operation
    assert "content" not in operation["responses"]["204"]


@contextmanager
def paused_request(send, monkeypatch, function=None):
    # Pause after authentication, just before the lock or the final edit/login step.
    paused, resume = Event(), Event()

    def pause():
        if not paused.is_set():
            paused.set()
            assert resume.wait(5)

    def before_sql(conn, cursor, sql, *args):
        if is_lock(sql) or sql.startswith("DELETE FROM login_sessions"):
            pause()

    if function:
        original = getattr(main, function)

        def wrapped(*args):
            pause()
            return original(*args)

        monkeypatch.setattr(main, function, wrapped)

    with listen("before_cursor_execute", before_sql), ThreadPoolExecutor(1) as pool:
        result = pool.submit(send)
        try:
            assert paused.wait(5)
            yield result
        finally:
            resume.set()


def test_late_delete_cannot_remove_recreated_account(db, monkeypatch):
    old = populate(db, "owner")
    with paused_request(lambda: client.delete(ACCOUNT, headers=old), monkeypatch) as pending:
        assert client.delete(ACCOUNT, headers=old).status_code == 204
        fresh = login(db, "owner")
        assert client.get(SUMMARY, headers=fresh).json() == {
            "month": "2026-12", "budget": None, "total": 0, "remaining": None,
        }
        assert save(fresh).status_code == 201
        keep = snapshot()
    invalid(pending.result())
    assert snapshot() == keep


@pytest.mark.parametrize("path, function", [
    (SUMMARY, "monthly_summary"), ("/v1/expenses?month=2026-12", "list_expenses"),
])
def test_late_read_cannot_see_replacement(db, monkeypatch, path, function):
    old = login(db, "owner")
    with paused_request(lambda: client.get(path, headers=old), monkeypatch, function) as pending:
        assert client.delete(ACCOUNT, headers=old).status_code == 204
        populate(db, "replacement")
    invalid(pending.result())


def test_login_after_delete_without_replacement(db, monkeypatch):
    old = populate(db, "owner")
    monkeypatch.setattr(main, "verify_google_token", AsyncMock(return_value="owner"))

    def sign_in():
        return client.post("/v1/auth/google", json={"id_token": "fake"})

    with paused_request(sign_in, monkeypatch, "create_session") as pending:
        assert client.delete(ACCOUNT, headers=old).status_code == 204
    response = pending.result()
    assert response.status_code == 200
    fresh = {"Authorization": "Bearer " + response.json()["token"]}
    assert client.get(SUMMARY, headers=fresh).json()["total"] == 0
    invalid(client.get(SUMMARY, headers=old))


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Requires PostgreSQL row locks")
@pytest.mark.parametrize("expired", [False, True], ids=["user_lock", "cleanup_order"])
def test_login_during_account_delete(db, monkeypatch, expired):
    old = populate(db, "owner")
    if expired:
        db.add(LoginSession(
            user_id=db.scalar(select(User.id)), token_hash=hash_token("expired"),
            expires_at=utc_now() - timedelta(days=1),
        ))
        db.commit()
    monkeypatch.setattr(main, "verify_google_token", AsyncMock(return_value="owner"))
    deleting, signing_in = Event(), Event()

    def overlap(conn, cursor, sql, *args):
        # Deletion holds the user row. If login already deleted the expired
        # session when it asks for that row, the two requests will deadlock.
        if not deleting.is_set():
            if sql.startswith("DELETE FROM login_sessions"):
                deleting.set()
                assert signing_in.wait(5)
        elif is_lock(sql) or sql.startswith("INSERT INTO login_sessions"):
            signing_in.set()

    with listen("before_cursor_execute", overlap), ThreadPoolExecutor(1) as pool:
        pending = pool.submit(client.delete, ACCOUNT, headers=old)
        assert deleting.wait(5)
        response = client.post("/v1/auth/google", json={"id_token": "fake"})
        assert pending.result(timeout=5).status_code == 204
    assert response.status_code == 200
    fresh = {"Authorization": "Bearer " + response.json()["token"]}
    invalid(client.get(SUMMARY, headers=old))
    assert client.get(SUMMARY, headers=fresh).json() == {
        "month": "2026-12", "budget": None, "total": 0, "remaining": None,
    }


@pytest.mark.parametrize("delete_first", [True, False])
@pytest.mark.parametrize("kind", ["manual", "receipt", "budget", "edit", "delete", "logout", "login"])
def test_overlapping_write(db, monkeypatch, kind, delete_first):
    headers = populate(db, "owner")
    phone = login(db, "owner")
    expense = "/v1/expenses/" + str(db.scalar(select(Expense.id)))
    old_id = db.scalar(select(User.id))
    db.close()
    monkeypatch.setattr(main, "verify_google_token", AsyncMock(return_value="owner"))
    method, path, body, status = {
        "manual": ("POST", "/v1/expenses", {**EXAMPLE, "request_id": str(uuid4())}, 201),
        "receipt": ("POST", "/v1/receipts", {
            "request_id": str(uuid4()), "today": EXAMPLE["spent_on"],
            "text": "Pembayaran QRIS Lunas\nTotal Rp25.000",
        }, 201),
        "budget": ("PUT", BUDGET, {"amount": 1}, 200),
        "edit": ("PATCH", expense, {"amount": 1}, 200),
        "delete": ("DELETE", expense, None, 204),
        "logout": ("DELETE", "/v1/auth/session", None, 204),
        "login": ("POST", "/v1/auth/google", {"id_token": "fake"}, 200),
    }[kind]

    def write():
        return client.request(method, path, json=body, headers=phone if kind != "login" else {})

    def remove():
        return client.delete(ACCOUNT, headers=headers)

    if delete_first:
        function = {"edit": "update_expense", "login": "create_session"}.get(kind)
        with paused_request(write, monkeypatch, function) as pending:
            assert remove().status_code == 204
            assert not any(snapshot().values())
            populate(db, "replacement")
            keep = snapshot()
            if engine.dialect.name == "sqlite":
                assert next(iter(keep[User])).id == old_id
        response = pending.result()
        if kind == "login":
            assert response.status_code == 200
            fresh = {"Authorization": "Bearer " + response.json()["token"]}
            assert client.get(SUMMARY, headers=fresh).json() == {
                "month": "2026-12", "budget": None, "total": 0, "remaining": None,
            }
            assert client.delete(ACCOUNT, headers=fresh).status_code == 204
        elif kind == "edit":
            assert response.status_code == 404
            assert response.json()["error"]["code"] == "not_found"
        elif kind == "logout":
            assert response.status_code == 204
        else:
            invalid(response)
        assert snapshot() == keep
    else:
        with paused_request(remove, monkeypatch) as pending:
            assert write().status_code == status
        assert pending.result().status_code == 204
        assert not any(snapshot().values())
    invalid(client.get(SUMMARY, headers=phone))
    assert engine.pool.checkedout() == 0
