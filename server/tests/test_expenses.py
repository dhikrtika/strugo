import logging
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, date, datetime, timedelta
from threading import Barrier, Event
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from auth import create_session, get_or_create_user
from database import engine
from db_helpers import database_time
from main import app
from models import Expense, LoginSession, User, utc_now

client = TestClient(app)
PATH = "/v1/expenses"
EXAMPLE = {
    "request_id": "c48e2a19-73d6-4b05-9f8c-1e6a0d5b3f72",
    "amount": 15000, "merchant": "Fotokopi Kampus", "spent_on": "2026-12-28",
}


def login(db, sub):
    session = create_session(db, get_or_create_user(db, sub))
    return {"Authorization": "Bearer " + session["token"]}


@pytest.fixture
def headers(db):
    return login(db, "user-a")


def save(headers, **changes):
    return client.post(PATH, headers=headers, json={**EXAMPLE, **changes})


def receipt(headers):
    response = client.post("/v1/receipts", headers=headers, json={
        "request_id": EXAMPLE["request_id"], "today": EXAMPLE["spent_on"],
        "text": "Pembayaran QRIS Lunas\nTotal Rp25.000",
    })
    assert response.status_code == 201
    return response.json()


def listed(headers, month="2026-12"):
    response = client.get(PATH, headers=headers, params={"month": month})
    assert response.status_code == 200
    return response.json()


def assert_invalid(response, *fields):
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    if fields:
        assert set(error["fields"]) == set(fields)
        assert all(error["fields"].values())
    else:
        assert "fields" not in error


@pytest.mark.parametrize("amount, merchant", [
    (1, "x"), (15000, "Fotokopi Kampus"), (1000000000, "😀" * 100),
])
def test_manual_expense(db, headers, amount, merchant):
    login(db, "user-b")
    response = save(
        headers, amount=amount, merchant=f" \t{merchant}\u2003 ",
        user_id=999, id="ignored", source="receipt", created_at="ignored",
    )
    assert response.status_code == 201
    row = db.scalars(select(Expense)).one()
    assert row.user_id == db.scalar(select(User.id).where(User.google_sub == "user-a"))
    assert row.request_id == UUID(EXAMPLE["request_id"])
    assert (row.amount, row.merchant, row.spent_on, row.source) == (
        amount, merchant, date(2026, 12, 28), "manual",
    )
    assert response.json() == {
        "id": str(row.id), "amount": amount, "merchant": merchant, "source": "manual",
        "spent_on": "2026-12-28", "created_at": database_time(row.created_at).isoformat().replace("+00:00", "Z"),
    }


@pytest.mark.parametrize("field, value", [
    ("amount", 0), ("amount", -1), ("amount", 1000000001), ("amount", 25000.5),
    ("amount", 25000.0), ("amount", "25000"), ("amount", True), ("amount", None),
    ("merchant", ""), ("merchant", " \t\u2003 "),
    ("merchant", "a" * 101), ("merchant", "a\x00b"), ("merchant", 123),
    ("spent_on", "2026-02-29"), ("spent_on", "2026-1-5"), ("spent_on", "20260105"),
    ("spent_on", "2026-12-28T00:00:00"), ("spent_on", 1798416000), ("spent_on", None),
])
def test_invalid_on_both_save_and_edit(db, headers, field, value):
    assert_invalid(save(headers, **{field: value}), field)
    assert db.query(Expense).count() == 0
    original = receipt(headers)
    response = client.patch(f"{PATH}/{original['id']}", headers=headers, json={field: value})
    assert_invalid(response, field)
    assert listed(headers) == {"expenses": [original]}


def test_null_merchant_is_still_invalid_on_edit(headers):
    original = receipt(headers)
    response = client.patch(f"{PATH}/{original['id']}", headers=headers, json={"merchant": None})
    assert_invalid(response, "merchant")
    assert listed(headers) == {"expenses": [original]}


def test_null_merchant_import_retry_and_duplicate(db, headers):
    missing = {key: value for key, value in EXAMPLE.items() if key != "merchant"}
    assert_invalid(client.post(PATH, headers=headers, json=missing), "merchant")
    saved = save(headers, merchant=None)
    assert saved.status_code == 201
    original = saved.json()
    assert original["merchant"] is None
    assert original["source"] == "manual"
    retry = save(headers, merchant=None, amount=1)
    assert retry.status_code == 201
    assert retry.json() == original

    body = {
        "request_id": str(uuid4()), "today": EXAMPLE["spent_on"],
        "text": "Pembayaran QRIS Lunas\nTotal Rp15.000",
    }
    duplicate = client.post("/v1/receipts", headers=headers, json=body)
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "possible_duplicate"
    assert duplicate.json()["expense"] == original
    assert listed(headers) == {"expenses": [original]}
    assert db.query(Expense).count() == 1


def test_required_fields_and_retry_after_invalid_input(db, headers):
    assert_invalid(client.post(PATH, headers=headers, json={}), *EXAMPLE)
    assert_invalid(save(headers, request_id="wrong"), "request_id")
    assert_invalid(save(headers, amount=0, merchant="", spent_on=1), "amount", "merchant", "spent_on")
    assert db.query(Expense).count() == 0
    assert save(headers).status_code == 201


def test_invalid_input_is_private(db, headers, caplog):
    caplog.set_level(logging.DEBUG)
    marker = "PRIVATE-INPUT-MARKER"
    invalid = save(headers, amount=marker, merchant=marker, request_id=marker, spent_on=marker)
    assert_invalid(invalid, "amount", "request_id", "spent_on")
    assert marker not in invalid.text
    for content in ('{"merchant":"' + marker + '",', '["' + marker + '"]'):
        response = client.post(PATH, headers=headers, content=content)
        assert_invalid(response)
        assert marker not in response.text
    assert marker not in caplog.text
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("from_receipt", [True, False])
def test_retry_per_user_across_sources(db, headers, from_receipt):
    if from_receipt:
        original = receipt(headers)
    else:
        first = save(headers)
        assert first.status_code == 201
        original = first.json()
    for changes in ({}, {"amount": 1, "merchant": "Toko B", "spent_on": "2025-01-01"}):
        retry = save(headers, **changes)
        assert retry.status_code == 201
        assert retry.json() == original
    assert db.query(Expense).count() == 1
    other = save(login(db, "user-b"))
    assert other.status_code == 201
    assert other.json()["id"] != original["id"]
    assert db.query(Expense).count() == 2


def test_identical_manual_purchases_are_allowed(db, headers):
    first = save(headers)
    second = save(headers, request_id=str(uuid4()))
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] != second.json()["id"]
    assert db.query(Expense).count() == 2


def test_simultaneous_saves(db, headers):
    ready = Barrier(2, timeout=5)

    def wait_for_both(conn, cursor, statement, parameters, context, executemany):
        if statement == "BEGIN IMMEDIATE" or statement.endswith("FOR UPDATE"):
            ready.wait()

    event.listen(engine, "before_cursor_execute", wait_for_both)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(save, [headers, headers])
    finally:
        event.remove(engine, "before_cursor_execute", wait_for_both)

    assert first.status_code == second.status_code == 201
    assert first.json() == second.json()
    assert db.query(Expense).count() == 1


@pytest.mark.parametrize("month, last", [
    ("2026-01", "31"), ("2024-02", "29"), ("2026-12", "31"), ("9999-12", "31"),
])
def test_month_boundaries_and_ownership(db, headers, month, last):
    assert listed(headers, month) == {"expenses": []}
    end = save(headers, spent_on=f"{month}-{last}")
    start = save(headers, spent_on=f"{month}-01", request_id=str(uuid4()))
    assert start.status_code == end.status_code == 201
    assert save(login(db, "user-b"), spent_on=f"{month}-01").status_code == 201
    outside = [date.fromisoformat(f"{month}-01") - timedelta(days=1)]
    if month != "9999-12":
        outside.append(date.fromisoformat(f"{month}-{last}") + timedelta(days=1))
    for day in outside:
        assert save(headers, spent_on=day.isoformat(), request_id=str(uuid4())).status_code == 201
    assert listed(headers, month) == {"expenses": [end.json(), start.json()]}


def test_sort_same_day_by_creation_time_then_id(db, headers):
    original = receipt(headers)
    for number, hour in [(1, 11), (3, 10), (2, 11)]:
        db.add(Expense(
            id=UUID(int=number), user_id=db.scalar(select(User.id)), request_id=uuid4(),
            source="manual", amount=number, merchant="Toko", spent_on=date(2026, 12, 28),
            created_at=datetime(2020, 1, 1, hour, tzinfo=UTC),
        ))
    db.commit()
    rows = listed(headers)["expenses"]
    assert rows[0] == original
    assert rows[0]["merchant"] is None
    assert [row["amount"] for row in rows[1:]] == [2, 1, 3]


@pytest.mark.parametrize("month", [
    None, "2026-13", "2026-00", "2026-1", "2026-12-01", "0000-01", "", "２０２６-１２", "2026-12\n",
])
def test_invalid_month(headers, month):
    params = {} if month is None else {"month": month}
    assert_invalid(client.get(PATH, headers=headers, params=params), "month")


def test_partial_edits_preserve_identity_and_move_months(db, headers):
    original = receipt(headers)
    path = f"{PATH}/{original['id']}"
    response = client.patch(path, headers=headers, json={
        "amount": 1, "request_id": str(uuid4()), "source": "manual", "created_at": "ignored",
        "id": str(uuid4()), "user_id": 999,
    })
    changed = {**original, "amount": 1}
    assert response.status_code == 200
    assert response.json() == changed
    assert listed(headers) == {"expenses": [changed]}
    response = client.patch(path, headers=headers, json={
        "spent_on": "2024-02-29", "merchant": "  " + "😀" * 100 + "  ", "amount": 1000000000,
    })
    moved = {**original, "amount": 1000000000, "merchant": "😀" * 100, "spent_on": "2024-02-29"}
    assert response.status_code == 200
    assert response.json() == moved
    assert listed(headers) == {"expenses": []}
    assert listed(headers, "2024-02") == {"expenses": [moved]}
    assert db.scalars(select(Expense)).one().request_id == UUID(EXAMPLE["request_id"])


def test_edit_requires_a_change(headers, caplog):
    original = receipt(headers)
    path = f"{PATH}/{original['id']}"
    for content in ("{}", '{"source":"manual"}', '{"merchant":"PRIVATE-MARKER",', "[]"):
        response = client.patch(path, headers=headers, content=content)
        assert_invalid(response)
        assert "PRIVATE-MARKER" not in response.text
    assert "PRIVATE-MARKER" not in caplog.text
    assert listed(headers) == {"expenses": [original]}


def test_edit_can_match_another_purchase(headers):
    first = save(headers)
    second = save(headers, amount=1, request_id=str(uuid4()))
    assert first.status_code == second.status_code == 201
    path = f"{PATH}/{second.json()['id']}"
    response = client.patch(path, headers=headers, json={"amount": EXAMPLE["amount"]})
    assert response.status_code == 200
    assert response.json() == {**second.json(), "amount": EXAMPLE["amount"]}


def test_edit_checks_ownership_before_body(db, headers):
    original = receipt(headers)
    other = login(db, "user-b")
    for body in ('{"amount":1}', '{"amount":null}', "{}", "[]", "{"):
        unknown = client.patch(f"{PATH}/{uuid4()}", headers=other, content=body)
        assert unknown.status_code == 404
        assert unknown.json()["error"]["code"] == "not_found"
        for target in (original["id"], "invalid"):
            response = client.patch(f"{PATH}/{target}", headers=other, content=body)
            assert response.status_code == 404
            assert response.json() == unknown.json()
    assert listed(headers) == {"expenses": [original]}


def test_authentication_first(db, headers):
    session = db.scalars(select(LoginSession)).one()
    session.expires_at = utc_now() - timedelta(seconds=1)
    db.commit()
    for auth in ({}, {"Authorization": "Bearer invalid"}, headers):
        for response in (
            client.get(PATH, headers=auth), client.get(PATH + "?month=bad", headers=auth),
            client.post(PATH, headers=auth, content="{"), save(auth),
            client.patch(PATH + "/invalid", headers=auth, content="{"),
            client.patch(f"{PATH}/{uuid4()}", headers=auth, json={"amount": 1}),
        ):
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "invalid_session"
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("edit", [False, True])
def test_failed_commit_keeps_database_usable(headers, failed_commit, edit, caplog):
    marker = "PRIVATE-MERCHANT-MARKER"
    if edit:
        original = receipt(headers)
        path = f"{PATH}/{original['id']}"

    def submit():
        if edit:
            return client.patch(path, headers=headers, json={"amount": 1, "merchant": marker})
        return save(headers, amount=1, merchant=marker)

    with failed_commit("expenses"):
        failed = submit()
        assert failed.status_code == 500
        assert failed.json() == {"error": {
            "code": "server_error", "message": "Ada masalah di server. Coba lagi nanti.",
        }}
    assert marker not in caplog.text
    assert listed(headers) == {"expenses": [original] if edit else []}
    retry = submit()
    assert retry.status_code == (200 if edit else 201)
    assert retry.json()["amount"] == 1
    assert listed(headers) == {"expenses": [retry.json()]}


def test_other_integrity_error_is_not_a_retry(db, headers, miss_first_lookup):
    winner = save(headers, amount=1, merchant="Toko")
    assert winner.status_code == 201
    miss_first_lookup()

    def fail_check(mapper, connection, expense):
        expense.amount = 0

    event.listen(Expense, "before_insert", fail_check)
    try:
        response = save(headers)
    finally:
        event.remove(Expense, "before_insert", fail_check)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "server_error"
    assert db.scalars(select(Expense)).one().amount == 1


def test_openapi_request_shapes():
    paths = client.get("/openapi.json").json()["paths"]
    month, = paths[PATH]["get"]["parameters"]
    assert (month["in"], month["name"], month["required"]) == ("query", "month", True)
    create = paths[PATH]["post"]
    edit = paths[PATH + "/{id}"]["patch"]
    assert edit["parameters"][0]["name"] == "id"
    for operation in (create, edit):
        body = operation["requestBody"]
        assert body["required"]
        schema = body["content"]["application/json"]["schema"]
        fields = schema["properties"]
        assert fields["amount"]["type"] == "integer"
        assert fields["spent_on"]["format"] == "date"
        if operation is create:
            assert set(schema["required"]) == set(EXAMPLE)
            assert {option["type"] for option in fields["merchant"]["anyOf"]} == {"string", "null"}
            assert fields["request_id"]["format"] == "uuid"
        else:
            assert fields["merchant"]["type"] == "string"
            assert set(fields) == {"amount", "merchant", "spent_on"}
            assert not schema.get("required")


@pytest.mark.parametrize("source", ["manual", "receipt"])
def test_delete_only_selected_expense(db, headers, source):
    if source == "receipt":
        original = receipt(headers)
        twin = client.post("/v1/receipts", headers=headers, json={
            "request_id": str(uuid4()), "today": EXAMPLE["spent_on"],
            "text": "Pembayaran QRIS Lunas\nTotal Rp25.000", "allow_duplicate": True,
        }).json()
    else:
        original = save(headers).json()
        twin = save(headers, request_id=str(uuid4())).json()
    earlier = save(headers, request_id=str(uuid4()), spent_on="2024-02-29").json()
    other = login(db, "user-b")
    theirs = save(other).json()
    rows = select(Expense.__table__)
    before = set(db.execute(rows))

    response = client.delete(f"{PATH}/{original['id']}", headers=headers)
    assert response.status_code == 204
    assert response.content == b""
    assert set(db.execute(rows)) == {r for r in before if str(r.id) != original["id"]}
    assert listed(headers) == {"expenses": [twin]}
    assert listed(headers, "2024-02") == {"expenses": [earlier]}
    assert listed(other) == {"expenses": [theirs]}


@pytest.mark.parametrize("method", ["PATCH", "DELETE"])
def test_unknown_foreign_and_invalid_ids(db, headers, method):
    mine = save(headers).json()
    other = login(db, "user-b")
    theirs = receipt(other)
    for target in (uuid4(), theirs["id"], "invalid"):
        response = client.request(method, f"{PATH}/{target}", headers=headers)
        assert response.status_code == 404
        assert response.content == (
            b'{"error":{"code":"not_found","message":"Catatan tidak ditemukan."}}'
        )
    assert listed(headers) == {"expenses": [mine]}
    assert listed(other) == {"expenses": [theirs]}


def test_delete_authenticates_before_checking_id(db, headers):
    original = receipt(headers)
    session = db.scalars(select(LoginSession)).one()
    session.expires_at = utc_now() - timedelta(seconds=1)
    db.commit()
    for auth in ({}, {"Authorization": "Bearer invalid"}, headers):
        for target in (original["id"], uuid4(), "invalid"):
            response = client.delete(f"{PATH}/{target}", headers=auth)
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "invalid_session"
    assert listed(login(db, "user-a")) == {"expenses": [original]}


def test_delete_twice(headers):
    path = f"{PATH}/{receipt(headers)['id']}"
    first = client.delete(path, headers=headers)
    assert first.status_code == 204
    retry = client.delete(path, headers=headers)
    assert retry.status_code == 404
    assert retry.json()["error"]["code"] == "not_found"


def test_simultaneous_deletes(headers):
    path = f"{PATH}/{receipt(headers)['id']}"
    ready = Barrier(10, timeout=5)

    def remove(_):
        ready.wait()
        return client.delete(path, headers=headers).status_code

    with ThreadPoolExecutor(max_workers=10) as pool:
        assert sorted(pool.map(remove, range(10))) == [204] + [404] * 9
    assert listed(headers) == {"expenses": []}


@pytest.mark.parametrize("phase", ["before_commit", "after_commit"])
def test_delete_during_edit(headers, phase, monkeypatch):
    import main

    original = receipt(headers)
    path = f"{PATH}/{original['id']}"
    updated, paused, resume, deleting = Event(), Event(), Event(), Event()
    update = main.update_expense
    lock = main.lock_expenses

    def observe_update(conn, cursor, sql, parameters, context, executemany):
        if sql.startswith("UPDATE expenses "):
            updated.set()

    def pause_edit(session):
        paused.set()
        assert resume.wait(timeout=5)

    def edit(db, *args):
        event.listen(db.connection(), "after_cursor_execute", observe_update)
        event.listen(db, phase, pause_edit)
        return update(db, *args)

    def start_delete(db, user_id):
        deleting.set()
        lock(db, user_id)

    monkeypatch.setattr(main, "update_expense", edit)
    monkeypatch.setattr(main, "lock_expenses", start_delete)
    with ThreadPoolExecutor(max_workers=2) as pool:
        patch = pool.submit(client.patch, path, headers=headers, json={"amount": 1})
        try:
            assert paused.wait(timeout=5)
            assert updated.is_set()
            delete = pool.submit(client.delete, path, headers=headers)
            assert deleting.wait(timeout=2)
            if phase == "before_commit":
                with pytest.raises(TimeoutError):
                    delete.result(timeout=0.1)
            else:
                assert delete.result(timeout=2).status_code == 204
            assert not patch.done()
        finally:
            resume.set()
        result = patch.result()
        assert delete.result().status_code == 204

    assert result.status_code == 200
    assert result.json() == {**original, "amount": 1}
    assert listed(headers) == {"expenses": []}


def test_failed_delete_commit_keeps_expense_and_allows_retry(headers, failed_commit):
    original = receipt(headers)
    path = f"{PATH}/{original['id']}"
    with failed_commit("expenses"):
        failed = client.delete(path, headers=headers)
        assert failed.status_code == 500
        assert failed.json() == {"error": {
            "code": "server_error", "message": "Ada masalah di server. Coba lagi nanti.",
        }}
    assert listed(headers) == {"expenses": [original]}
    retry = client.delete(path, headers=headers)
    assert retry.status_code == 204
    assert listed(headers) == {"expenses": []}


def test_delete_releases_request_id_and_preserves_sessions(db, headers):
    original = save(headers).json()
    second = login(db, "user-a")
    other = login(db, "user-b")
    sessions = select(LoginSession.__table__)
    before = set(db.execute(sessions))
    response = client.delete(f"{PATH}/{original['id']}", headers=headers)
    assert response.status_code == 204
    assert set(db.execute(sessions)) == before
    retry = save(headers)
    assert retry.status_code == 201
    assert retry.json()["id"] != original["id"]
    assert listed(second) == {"expenses": [retry.json()]}
    assert listed(other) == {"expenses": []}


def test_delete_openapi():
    paths = client.get("/openapi.json").json()["paths"]
    operation = paths[PATH + "/{id}"]["delete"]
    param, = operation["parameters"]
    assert (param["name"], param["in"], param["required"]) == ("id", "path", True)
    assert param["schema"]["format"] == "uuid"
    assert operation["security"] == [{"HTTPBearer": []}]
    assert "requestBody" not in operation
    assert "content" not in operation["responses"]["204"]


@pytest.fixture(params=[PATH, "/v1/receipts"])
def post(request):
    def submit(headers, **changes):
        if request.param == PATH:
            return save(headers, **changes)
        return client.post(request.param, headers=headers, json={
            "request_id": EXAMPLE["request_id"], "today": EXAMPLE["spent_on"],
            "text": "Pembayaran QRIS Lunas\nTotal Rp25.000", **changes,
        })

    return submit


@pytest.fixture
def locked_statements():
    # A second writer must be blocked even before the first lookup.
    observed = []

    def probe(conn, cursor, sql, parameters, context, executemany):
        if "FROM expenses" not in sql and not sql.startswith("INSERT INTO expenses"):
            return
        if engine.dialect.name == "postgresql":
            with engine.connect() as writer, pytest.raises(OperationalError) as error:
                writer.exec_driver_sql("SELECT id FROM users FOR UPDATE NOWAIT")
            assert error.value.orig.sqlstate == "55P03"
            observed.append(sql.split()[0])
            return
        with closing(sqlite3.connect(engine.url.database, timeout=0)) as writer:
            try:
                writer.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as error:
                assert error.sqlite_errorcode == sqlite3.SQLITE_BUSY
                observed.append(sql.split()[0])
            else:
                observed.append("unlocked")

    event.listen(engine, "before_cursor_execute", probe)
    try:
        yield observed
    finally:
        event.remove(engine, "before_cursor_execute", probe)


def test_save_and_delete_hold_write_lock(headers, post, locked_statements):
    saved = post(headers)
    assert saved.status_code == 201
    deleted = client.delete(f"{PATH}/{saved.json()['id']}", headers=headers)
    assert deleted.status_code == 204
    assert locked_statements[0] == "SELECT"
    assert locked_statements[-2:] == ["INSERT", "DELETE"]
    assert "unlocked" not in locked_statements


def test_unique_conflict_keeps_lock_until_winner_is_read(
    headers, post, miss_first_lookup, locked_statements,
):
    winner = post(headers)
    assert winner.status_code == 201
    locked_statements.clear()
    miss_first_lookup()
    retry = post(headers, allow_duplicate=True)
    assert retry.status_code == 201
    assert retry.json() == winner.json()
    assert locked_statements == ["INSERT", "SELECT"]


def test_receipt_duplicate_stays_locked(headers, locked_statements):
    original = receipt(headers)
    locked_statements.clear()
    duplicate = client.post("/v1/receipts", headers=headers, json={
        "request_id": str(uuid4()), "today": EXAMPLE["spent_on"],
        "text": "Pembayaran QRIS Lunas\nTotal Rp25.000",
    })
    assert duplicate.status_code == 409
    assert duplicate.json()["expense"] == original
    assert locked_statements.count("SELECT") >= 2
    assert "unlocked" not in locked_statements


def test_delete_after_save_commit_before_response(headers, post):
    saved = []

    def delete_after_commit(session):
        if session.in_nested_transaction() or saved:
            return
        saved.extend(listed(headers)["expenses"])
        deleted = client.delete(f"{PATH}/{saved[0]['id']}", headers=headers)
        assert deleted.status_code == 204

    event.listen(Session, "after_commit", delete_after_commit)
    try:
        response = post(headers)
    finally:
        event.remove(Session, "after_commit", delete_after_commit)
    assert response.status_code == 201
    assert saved == [response.json()]
    assert listed(headers) == {"expenses": []}


@pytest.mark.parametrize("mode", ["retry", "distinct", "mixed"])
def test_twenty_parallel_writes(db, headers, post, mode):
    other = login(db, "user-b")
    if mode == "mixed":
        original = post(headers).json()
    ready = Barrier(21, timeout=10)

    def submit(index):
        ready.wait()
        if index == 20:
            return post(other)
        if mode == "mixed" and index % 2:
            return client.delete(f"{PATH}/{original['id']}", headers=headers)
        if mode == "distinct":
            return post(headers, request_id=str(uuid4()), allow_duplicate=True)
        return post(headers)

    with ThreadPoolExecutor(max_workers=21) as pool:
        *responses, theirs = pool.map(submit, range(21))
    assert theirs.status_code == 201
    assert listed(other) == {"expenses": [theirs.json()]}
    if mode == "mixed":
        assert sorted(r.status_code for r in responses[1::2]) == [204] + [404] * 9
        responses = responses[::2]
    assert all(r.status_code == 201 for r in responses)
    ids = {r.json()["id"] for r in responses}
    assert theirs.json()["id"] not in ids
    if mode == "mixed":
        ids.discard(original["id"])
        assert len(ids) <= 1
    else:
        assert len(ids) == (20 if mode == "distinct" else 1)
    assert {row["id"] for row in listed(headers)["expenses"]} == ids


def test_write_transactions_close(headers, observer, failed_commit):
    def check(response, status):
        assert response.status_code == status
        assert engine.pool.checkedout() == 0
        if engine.dialect.name == "sqlite":
            with observer:
                observer.execute("BEGIN EXCLUSIVE")
        else:
            with observer.transaction():
                observer.execute("LOCK TABLE expenses, users IN ACCESS EXCLUSIVE MODE NOWAIT")

    with failed_commit("expenses"):
        failed = save(headers)
    check(failed, 500)
    saved = save(headers)
    check(saved, 201)
    check(save(headers), 201)
    path = f"{PATH}/{saved.json()['id']}"
    check(client.delete(path, headers=headers), 204)
    check(client.delete(path, headers=headers), 404)
    receipt(headers)
    body = {"request_id": str(uuid4()), "today": EXAMPLE["spent_on"]}
    for text, status in [("?", 422), ("Pembayaran QRIS Lunas\nTotal Rp25.000", 409)]:
        check(client.post("/v1/receipts", headers=headers, json={**body, "text": text}), status)


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Memerlukan pg_terminate_backend.")
def test_request_after_idle_disconnect(headers):
    with engine.connect() as killer:
        with engine.connect() as connection:
            pid = connection.exec_driver_sql("SELECT pg_backend_pid()").scalar_one()
        assert killer.exec_driver_sql("SELECT pg_terminate_backend(%s, 5000)", (pid,)).scalar_one()
    assert listed(headers) == {"expenses": []}
