from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from sqlalchemy import event, select

from database import engine
from models import Budget, LoginSession, utc_now
from test_expenses import assert_invalid, client, headers, login, receipt, save

BUDGETS = "/v1/budgets"
SUMMARY = "/v1/summary"
MONTH = "2026-12"


def put(headers, amount, month=MONTH, **extra):
    response = client.put(
        f"{BUDGETS}/{month}", headers=headers, json={"amount": amount, **extra},
    )
    assert response.status_code == 200
    assert response.json() == {"month": month, "amount": amount}
    assert type(response.json()["amount"]) is int


def spend(headers, amount, day="2026-12-28"):
    response = save(headers, amount=amount, spent_on=day, request_id=str(uuid4()))
    assert response.status_code == 201
    return response.json()["id"]


def check_summary(headers, budget, total, remaining, month=MONTH):
    response = client.get(SUMMARY, headers=headers, params={"month": month})
    assert response.status_code == 200
    data = response.json()
    assert data == {
        "month": month, "budget": budget, "total": total, "remaining": remaining,
    }
    for field in ("budget", "total", "remaining"):
        assert data[field] is None or type(data[field]) is int


def test_create_and_replace_budget(db, headers):
    put(headers, 1, user_id=999, ignored={"amount": 0})
    assert db.execute(select(Budget.month, Budget.amount)).one() == (MONTH, 1)
    put(headers, 1000000000)
    assert db.execute(select(Budget.month, Budget.amount)).one() == (MONTH, 1000000000)


@pytest.mark.parametrize("body", [
    {"amount": value} for value in (0, -1, 1000000001, 25000.0, 25000.5, "25000", True, None)
] + [{}])
def test_invalid_amount(db, headers, body):
    put(headers, 500)
    response = client.put(f"{BUDGETS}/{MONTH}", headers=headers, json=body)
    assert_invalid(response, "amount")
    assert response.json()["error"]["fields"]["amount"] == (
        "Isi nominal dengan angka bulat dari 1 sampai 1000000000."
    )
    assert db.scalars(select(Budget.amount)).one() == 500


@pytest.mark.parametrize("body", [
    "{", '{"amount":NaN}', '{"amount":1,"amount":2}', '{"amount":1,"x":{"a":1,"a":2}}', "[]",
])
def test_invalid_body(db, headers, body):
    put(headers, 500)
    response = client.put(f"{BUDGETS}/{MONTH}", headers=headers, content=body)
    assert_invalid(response)
    assert db.scalars(select(Budget.amount)).one() == 500


@pytest.mark.parametrize("month", [
    "2026-13", "2026-1", "0000-01", "2026-12-01", "２０２６-12", "2026-12\n",
])
def test_invalid_month(db, headers, month):
    path_month = month.replace("\n", "%0A")
    for response in (
        client.put(f"{BUDGETS}/{path_month}", headers=headers, json={"amount": 10}),
        client.get(SUMMARY, headers=headers, params={"month": month}),
    ):
        assert_invalid(response, "month")
        assert response.json()["error"]["fields"]["month"] == (
            "Gunakan bulan yang valid dalam format YYYY-MM."
        )
    assert db.query(Budget).count() == 0


def test_summary_requires_month(headers):
    assert_invalid(client.get(SUMMARY, headers=headers), "month")


def test_summary_including_large_total(headers):
    put(headers, 1500000)
    check_summary(headers, 1500000, 0, 1500000)
    spend(headers, 400000)
    check_summary(headers, 1500000, 400000, 1100000)
    for _ in range(3):
        spend(headers, 1000000000)
    check_summary(headers, 1500000, 3000400000, -2998900000)


def test_nearest_budget_across_gaps_and_after_change(headers):
    spend(headers, 75000, "2025-11-30")
    put(headers, 500, "2025-12")
    put(headers, 800, "2026-08")
    check_summary(headers, None, 75000, None, "2025-11")
    check_summary(headers, 500, 0, 500, "2026-07")
    check_summary(headers, 800, 0, 800)
    put(headers, 600, "2025-12")
    check_summary(headers, 600, 0, 600, "2026-07")
    check_summary(headers, 800, 0, 800, "2026-08")
    check_summary(headers, 800, 0, 800)
    check_summary(headers, None, 75000, None, "2025-11")


@pytest.mark.parametrize("before, first, last, after", [
    ("2024-01-31", "2024-02-01", "2024-02-29", "2024-03-01"),
    ("2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01"),
    ("9999-11-30", "9999-12-01", "9999-12-31", None),
])
def test_spent_on_boundaries(headers, before, first, last, after):
    month = first[:7]
    put(headers, 100, month)
    spend(headers, 1, before)
    spend(headers, 2, first)
    spend(headers, 4, last)
    if after:
        check_summary(headers, 100, 0, 100, after[:7])
        spend(headers, 8, after)
    check_summary(headers, 100, 6, 94, month)


def test_summary_tracks_manual_receipt_edit_move_and_delete(headers):
    put(headers, 50000)
    expense_id = spend(headers, 10000)
    check_summary(headers, 50000, 10000, 40000)
    receipt(headers)
    check_summary(headers, 50000, 35000, 15000)
    path = f"/v1/expenses/{expense_id}"
    assert client.patch(path, headers=headers, json={"amount": 20000}).status_code == 200
    check_summary(headers, 50000, 45000, 5000)
    assert client.patch(path, headers=headers, json={"spent_on": "2027-01-01"}).status_code == 200
    check_summary(headers, 50000, 25000, 25000)
    check_summary(headers, 50000, 20000, 30000, "2027-01")
    assert client.delete(path, headers=headers).status_code == 204
    check_summary(headers, 50000, 0, 50000, "2027-01")
    check_summary(headers, 50000, 25000, 25000)


def test_users_have_separate_budgets_and_totals(db, headers):
    other = login(db, "user-b")
    put(headers, 100)
    spend(headers, 20)
    spend(other, 35)
    check_summary(other, None, 35, None)
    put(other, 250)
    put(headers, 150)
    check_summary(headers, 150, 20, 130)
    check_summary(other, 250, 35, 215)
    put(other, 500, "2027-01")
    check_summary(headers, 150, 0, 150, "2027-02")


def test_session_checked_before_body_and_month(db, headers):
    db.scalars(select(LoginSession)).one().expires_at = utc_now() - timedelta(seconds=1)
    db.commit()
    for auth in ({}, {"Authorization": "Bearer invalid"}, headers):
        for response in (
            client.put(f"{BUDGETS}/bad", headers=auth, content="{"),
            client.put(f"{BUDGETS}/{MONTH}", headers=auth, json={"amount": 1}),
            client.get(SUMMARY, headers=auth),
            client.get(SUMMARY + "?month=bad", headers=auth),
            client.get(SUMMARY + "?month=" + MONTH, headers=auth),
        ):
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "invalid_session"
    assert db.query(Budget).count() == 0


def test_twenty_parallel_puts(db, headers):
    ready = Barrier(20, timeout=10)

    def submit(amount):
        ready.wait()
        put(headers, amount)

    with ThreadPoolExecutor(max_workers=20) as pool:
        list(pool.map(submit, range(1, 21)))
    assert db.scalars(select(Budget.amount)).one() in range(1, 21)


def test_failed_commit_releases_lock_and_keeps_budget(headers, observer, failed_commit):
    put(headers, 100)
    with failed_commit("budgets"):
        failed = client.put(f"{BUDGETS}/{MONTH}", headers=headers, json={"amount": 200})
        assert failed.status_code == 500
        assert failed.json() == {"error": {
            "code": "server_error", "message": "Ada masalah di server. Coba lagi nanti.",
        }}
    assert observer.execute("SELECT amount FROM budgets").fetchall() == [(100,)]
    if engine.dialect.name == "sqlite":
        observer.execute("BEGIN IMMEDIATE")
        observer.rollback()
    else:
        with observer.transaction():
            observer.execute("LOCK TABLE budgets, users IN ACCESS EXCLUSIVE MODE NOWAIT")
    put(headers, 200)
    check_summary(headers, 200, 0, 200)


def test_summary_query_count_is_fixed(headers):
    def count_queries(total):
        statements = []

        def record(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement)

        event.listen(engine, "before_cursor_execute", record)
        try:
            check_summary(headers, 100, total, 100 - total)
        finally:
            event.remove(engine, "before_cursor_execute", record)
        return len(statements)

    put(headers, 100, "2020-01")
    empty = count_queries(0)
    for month in range(1, 11):
        put(headers, 100, f"2026-{month:02}")
        spend(headers, 1)
    assert count_queries(10) == empty <= 3  # Includes the session check.


def test_budget_openapi():
    paths = client.get("/openapi.json").json()["paths"]
    update = paths[BUDGETS + "/{month}"]["put"]
    for operation, location in ((update, "path"), (paths[SUMMARY]["get"], "query")):
        month, = operation["parameters"]
        assert (month["in"], month["name"], month["required"]) == (location, "month", True)
        assert "200" in operation["responses"]
    body = update["requestBody"]
    assert body["required"]
    schema = body["content"]["application/json"]["schema"]
    assert schema["required"] == ["amount"]
    amount = schema["properties"]["amount"]
    assert (amount["type"], amount["minimum"], amount["maximum"]) == ("integer", 1, 1000000000)
