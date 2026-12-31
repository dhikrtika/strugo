import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from threading import Barrier
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.exc import IntegrityError

from auth import create_session, get_or_create_user
from database import engine
from db_helpers import database_time
from main import app
from models import Expense, LoginSession, User, utc_now

client = TestClient(app)
PATH = "/v1/receipts"
EXAMPLE = {
    "request_id": "7d0f3c52-9a41-4e0b-8c36-2b1f5e7a9d10",
    "text": "PEMBAYARAN QRIS BERHASIL\nWARUNG BU SARI\n28 Des 2026 12:14 WIB\n"
            "Total Rp25.000\nBiaya admin Rp0\nNo. Ref 000000123456",
    "today": "2026-12-28",
    "allow_duplicate": False,
}


def login(db, sub):
    session = create_session(db, get_or_create_user(db, sub))
    return {"Authorization": "Bearer " + session["token"]}


@pytest.fixture
def headers(db):
    return login(db, "user-a")


def send(headers, **changes):
    return client.post(PATH, headers=headers, json={**EXAMPLE, **changes})


def test_example_saved_for_current_user(db, headers):
    login(db, "user-b")
    response = send(headers, user_id=999, source="manual", amount=1)
    assert response.status_code == 201
    row = db.scalars(select(Expense)).one()
    assert row.user_id == db.scalar(select(User.id).where(User.google_sub == "user-a"))
    assert row.request_id == UUID(EXAMPLE["request_id"])
    assert (row.amount, row.merchant, row.spent_on, row.source) == (
        25000, "WARUNG BU SARI", date(2026, 12, 28), "receipt",
    )
    data = response.json()
    assert data == {
        "id": str(row.id), "amount": 25000, "merchant": "WARUNG BU SARI",
        "spent_on": "2026-12-28", "source": "receipt", "created_at": data["created_at"],
    }
    if engine.dialect.name == "postgresql":
        assert row.created_at.utcoffset() is not None
    assert data["created_at"].endswith("Z")
    assert datetime.fromisoformat(data["created_at"]) == database_time(row.created_at)


def test_requires_session_before_reading_even_invalid_json(db, headers, monkeypatch):
    session = db.scalars(select(LoginSession)).one()
    session.expires_at = utc_now() - timedelta(seconds=1)
    db.commit()

    def unexpected_read(text):
        pytest.fail("Reader called without a valid session")

    monkeypatch.setattr("expenses.read_receipt", unexpected_read)
    for auth in ({}, {"Authorization": "Bearer invalid"}, headers):
        for body in (json.dumps(EXAMPLE), "{"):
            response = client.post(
                PATH, headers={**auth, "Content-Type": "application/json"}, content=body
            )
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "invalid_session"
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("field, value", [
    ("request_id", "wrong"), ("request_id", 1), ("request_id", None),
    ("text", ""), ("text", " \t\n\u2003"), ("text", 123), ("text", None),
    ("text", "😀" * 10001),
    ("today", "2026-02-29"), ("today", "2026-1-01"), ("today", "20261228"),
    ("today", "2026-12-28T00:00:00"), ("today", 1798416000), ("today", None),
    ("allow_duplicate", 0), ("allow_duplicate", "true"), ("allow_duplicate", None),
], ids=lambda value: "too-long" if isinstance(value, str) and len(value) > 10000 else None)
def test_invalid_field(db, headers, field, value):
    response = send(headers, **{field: value})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert list(error["fields"]) == [field]
    assert error["fields"][field]
    assert db.query(Expense).count() == 0


def test_required_fields(headers):
    response = client.post(PATH, headers=headers, json={})
    assert response.status_code == 422
    assert set(response.json()["error"]["fields"]) == {"request_id", "text", "today"}


@pytest.mark.parametrize("escaped", [True, False])
def test_ten_thousand_emoji_fit(headers, escaped):
    content = json.dumps({**EXAMPLE, "text": "😀" * 10000}, ensure_ascii=escaped)
    response = client.post(
        PATH, headers={**headers, "Content-Type": "application/json"}, content=content
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "amount_not_found"


@pytest.mark.parametrize("text", ["?", "Total Rp0", "Total Rp1.000.000.001"])
def test_unreadable_amount_can_retry(db, headers, text):
    response = send(headers, text=text)
    assert response.status_code == 422
    assert response.json() == {"error": {
        "code": "amount_not_found", "message": "Nominal tidak terbaca. Isi sendiri, ya."
    }}
    assert db.query(Expense).count() == 0
    assert send(headers).status_code == 201


def test_total_without_payment_proof_saves_nothing(db, headers):
    response = send(headers, text="Total Rp25.000")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "amount_not_found"
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("detail", [
    "Total\n0812345678", "Total: 0812345678", "Total\n025000", "Total dibayar 628123456",
    "Total 62812345", "Total\n628123456789", "Total +62 812 345 678", "Bayar\n0812-345-678",
    "Total Rp0812345678", "Total\nRp 0215551234", "Total Rp628123456", "IDR 0812345678",
    "Total Rp +62 812 345 678", "Total Rp0812-345-678", "Jumlah Rp0812345678",
    "Total Rp25.000\nREF\nUND", "Total Rp25.000\n rEf \n\n uNd ",
    "Total Rp25.000\nREF\nUNDED", "Total Rp25.000\nREF\nUNDS", "Total Rp25.000\nREF\nUNDING",
    "Total Rp25.000\nREF:\nUND", "Total Rp25.000\nREF:\nUNDED",
])
def test_phone_amount_or_split_refund_opens_form(db, headers, detail):
    text = f"Pembayaran QRIS Berhasil\nMerchant: Kedai Uji\n{detail}\n28 Des 2026"
    response = send(headers, text=text)
    assert response.status_code == 422
    assert response.json() == {"error": {
        "code": "amount_not_found", "message": "Nominal tidak terbaca. Isi sendiri, ya.",
    }}
    assert db.query(Expense).count() == 0


def test_unclear_receipt_returns_422_even_when_amount_is_read(db, headers):
    response = send(
        headers,
        text="Pembayaran Berhasil\nWarung Bu Sari\nTotal Rp25.000\nBaris asing misterius",
    )
    assert response.status_code == 422
    assert response.json() == {"error": {
        "code": "amount_not_found", "message": "Nominal tidak terbaca. Isi sendiri, ya.",
    }}
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("stamp", [
    "Tanggal transaksi 2026-12-30", "Tanggal cetak 2026-12-27",
    "No. Ref 123\n31/11/2026", "28 Des 2026\nTanggal transaksi 27 Nov 2026",
])
def test_uncertain_dates_do_not_save_as_today(db, headers, stamp):
    response = send(headers, text=f"Pembayaran berhasil\nToko Biru\nTotal Rp25.000\n{stamp}")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "amount_not_found"
    assert db.query(Expense).count() == 0


def test_retry_returns_original_for_this_user_only(db, headers):
    first = send(headers)
    assert first.status_code == 201
    for text in ("Total Rp1", "?"):
        retry = send(headers, text=text, today="2025-01-01", allow_duplicate=True)
        assert retry.status_code == 201
        assert retry.json() == first.json()

    other = send(login(db, "user-b"))
    assert other.status_code == 201
    assert other.json()["id"] != first.json()["id"]
    assert db.query(Expense).count() == 2


@pytest.mark.parametrize("next_user", ["user-a", "user-b"])
def test_save_after_failed_commit(db, headers, observer, failed_commit, next_user):
    other = login(db, "user-b")
    with failed_commit("expenses"):
        failed = send(headers, text="Pembayaran QRIS Lunas\nTotal Rp70.001")
        assert failed.status_code == 500

    if next_user == "user-a":
        response = send(headers, text="Pembayaran QRIS Lunas\nTotal Rp70.001")
        amount = 70001
    else:
        response = send(other, text="Pembayaran QRIS Lunas\nTotal Rp81.000", request_id=str(uuid4()))
        amount = 81000
    assert response.status_code == 201
    rows = observer.execute(
        "SELECT expenses.id, users.google_sub, expenses.amount "
        "FROM expenses JOIN users ON users.id = expenses.user_id"
    ).fetchall()
    saved_id = UUID(response.json()["id"])
    assert rows == [(saved_id.hex if engine.dialect.name == "sqlite" else saved_id, next_user, amount)]


def test_ordinary_errors_reuse_connection(headers):
    with engine.connect() as connection:
        original = connection.connection.driver_connection
    assert send({"Authorization": "Bearer unknown"}).status_code == 401
    assert send(headers, text="?").status_code == 422
    assert send(headers).status_code == 201
    assert send(headers, request_id=str(uuid4())).status_code == 409
    with engine.connect() as connection:
        assert connection.connection.driver_connection is original


@pytest.mark.parametrize("duplicate", [False, True])
def test_simultaneous_retries(db, headers, duplicate):
    ready = Barrier(2, timeout=5)

    def wait_for_both(conn, cursor, statement, parameters, context, executemany):
        if statement == "BEGIN IMMEDIATE" or statement.endswith("FOR UPDATE"):
            ready.wait()

    event.listen(engine, "before_cursor_execute", wait_for_both)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(send, headers)
            changes = {"request_id": str(uuid4())} if duplicate else {}
            second = pool.submit(send, headers, **changes)
            saved, retry = sorted([first.result(), second.result()], key=lambda r: r.status_code)
    finally:
        event.remove(engine, "before_cursor_execute", wait_for_both)

    assert saved.status_code == 201
    if duplicate:
        assert retry.status_code == 409
        assert retry.json()["expense"] == saved.json()
    else:
        assert retry.status_code == 201
        assert retry.json() == saved.json()
    assert db.query(Expense).count() == 1


def test_retry_saved_while_reading_is_not_a_duplicate(db, headers, miss_first_lookup):
    assert send(headers).status_code == 201
    miss_first_lookup()
    response = send(headers)
    assert response.status_code == 201
    assert response.json()["id"] == str(db.scalars(select(Expense)).one().id)


def save_competing_expense(headers, miss_first_lookup):
    winner = send(headers, text="Pembayaran QRIS Lunas\nTotal Rp1")
    assert winner.status_code == 201
    miss_first_lookup()


@pytest.mark.parametrize("code, constraint, status", [
    ("23505", "uq_expenses_user_request", 201),
    ("23505", "expenses_pkey", 500),
    ("23514", "uq_expenses_user_request", 500),
])
def test_postgres_request_conflict(db, headers, code, constraint, status, miss_first_lookup):
    save_competing_expense(headers, miss_first_lookup)

    def fail_insert(mapper, connection, expense):
        driver_error = Exception()
        driver_error.sqlstate = code
        driver_error.diag = SimpleNamespace(constraint_name=constraint)
        raise IntegrityError(None, None, driver_error)

    event.listen(Expense, "before_insert", fail_insert)
    try:
        response = send(headers)
    finally:
        event.remove(Expense, "before_insert", fail_insert)
    assert response.status_code == status
    saved = db.scalars(select(Expense)).one()
    if status == 201:
        assert response.json()["id"] == str(saved.id)


def test_other_integrity_error_stays_500_even_when_a_retry_succeeded(db, headers, miss_first_lookup):
    save_competing_expense(headers, miss_first_lookup)

    def fail_check(mapper, connection, expense):
        expense.amount = 0

    event.listen(Expense, "before_insert", fail_check)
    try:
        response = send(headers)
    finally:
        event.remove(Expense, "before_insert", fail_check)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "server_error"
    assert db.scalars(select(Expense)).one().amount == 1


def test_newest_duplicate_includes_manual_expenses(db, headers):
    first = send(headers)
    assert first.status_code == 201
    manual = Expense(
        user_id=db.scalar(select(User.id)), request_id=uuid4(), source="manual",
        amount=25000, merchant="WARUNG BU SARI", spent_on=date(2026, 12, 28),
        created_at=utc_now() + timedelta(seconds=1),
    )
    db.add(manual)
    db.commit()
    body = {**EXAMPLE, "request_id": str(uuid4())}
    del body["allow_duplicate"]
    duplicate = client.post(PATH, headers=headers, json=body)
    assert duplicate.status_code == 409
    assert duplicate.json() == {
        "error": {
            "code": "possible_duplicate",
            "message": "Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?",
        },
        "expense": {
            "id": str(manual.id), "amount": 25000, "merchant": "WARUNG BU SARI",
            "source": "manual",
            "spent_on": "2026-12-28", "created_at": database_time(manual.created_at).isoformat().replace("+00:00", "Z"),
        },
    }
    assert db.query(Expense).count() == 2
    confirmed = send(headers, **body, allow_duplicate=True)
    assert confirmed.status_code == 201
    assert confirmed.json()["source"] == "receipt"
    assert db.query(Expense).count() == 3


def test_two_missing_merchants_match(db, headers):
    first = send(headers, text="Pembayaran QRIS Lunas\nTotal Rp25.000")
    duplicate = send(headers, text="Pembayaran QRIS Lunas\nTotal Rp25.000", request_id=str(uuid4()))
    assert first.status_code == 201
    assert duplicate.status_code == 409
    assert duplicate.json()["expense"] == first.json()
    assert db.query(Expense).count() == 1


@pytest.mark.parametrize("changes", [
    {"text": "WARUNG BU SARI\nTotal Rp25.001\nLunas"},
    {"text": "Warung Bu Sari\nTotal Rp25.000\nLunas"},
    {"text": "Pembayaran QRIS Lunas\nTotal Rp25.000"},
    {"today": "2026-12-27", "text": "WARUNG BU SARI\nTotal Rp25.000\nLunas"},
])
def test_different_expense_is_saved(headers, changes):
    assert send(headers).status_code == 201
    assert send(headers, request_id=str(uuid4()), **changes).status_code == 201


@pytest.mark.parametrize("printed, expected", [
    ("", "2026-12-28"), ("2025-12-28", "2025-12-28"),
    ("2026-12-29", "2026-12-29"),
])
def test_missing_merchant_and_date_fallback(headers, printed, expected):
    response = send(headers, text="Pembayaran QRIS Lunas\n" + printed + "\nTotal Rp1")
    assert response.status_code == 201
    assert response.json()["merchant"] is None
    assert response.json()["spent_on"] == expected


@pytest.mark.parametrize("text", [
    "Total Rp70.001\nLunas", "Total Rp81.000\nLunas", "Total Rp25.000\nLunas",
    "\nTotal Rp1\nLunas", "2025-12-28\nTotal Rp1\nLunas", "2026-12-29\nTotal Rp1\nLunas",
    "2026-12-30\nTotal Rp1\nLunas", "2026-12-30\nTotal Rp1\nPembayaran Lunas",
    "Total Rp70.001\nPembayaran Lunas", "Total Rp81.000\nPembayaran Lunas",
    "Total Rp25.000\nPembayaran Lunas", "\nTotal Rp1\nPembayaran Lunas",
    "2025-12-28\nTotal Rp1\nPembayaran Lunas", "2026-12-29\nTotal Rp1\nPembayaran Lunas",
    "Pembayaran QRIS Lunas\n2026-12-30\nTotal Rp1",
    "Transfer Berhasil\nPenerima: Rani\nTotal Rp25.000",
    "Pembayaran QRIS Berhasil\nMerchant: JULO\nTotal Rp25.000",
])
def test_missing_purchase_or_impossible_date_opens_form(db, headers, text):
    response = send(headers, text=text)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "amount_not_found"
    assert db.query(Expense).count() == 0


def test_database_error_hides_parameters(db):
    marker = "PRIVATE-PARAMETER-MARKER"
    db.add_all([User(google_sub=marker), User(google_sub=marker)])
    with pytest.raises(IntegrityError) as error:
        db.flush()
    assert marker not in str(error.value)
    assert marker not in str(error.value.orig)


def test_private_text_never_escapes_even_on_failure(db, headers, caplog, monkeypatch):
    caplog.set_level(logging.DEBUG)
    marker = "PRIVATE-RECEIPT-MARKER"
    text = EXAMPLE["text"] + marker
    broken = client.post(
        PATH, headers={**headers, "Content-Type": "application/json"},
        content='{"text":"' + marker + '",',
    )
    invalid = send(headers, text=marker, today=123)
    unreadable = send(headers, text=marker)
    saved = send(headers, text=text)
    duplicate = send(headers, text=text, request_id=str(uuid4()))

    def fail_read(raw_text):
        raise RuntimeError(raw_text)

    monkeypatch.setattr("expenses.read_receipt", fail_read)
    failed = send(headers, text=text, request_id=str(uuid4()))

    assert broken.status_code == invalid.status_code == unreadable.status_code == 422
    assert broken.json()["error"]["code"] == "validation_error"
    assert "fields" not in broken.json()["error"]
    assert saved.status_code == 201
    assert duplicate.status_code == 409
    assert failed.status_code == 500
    assert failed.json()["error"]["code"] == "server_error"
    for response in (broken, invalid, unreadable, saved, duplicate, failed):
        assert marker not in response.text
    assert marker not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    if engine.dialect.name == "sqlite":
        assert marker not in "\n".join(db.connection().connection.iterdump())
    else:
        for table in Expense.metadata.sorted_tables:
            for row in db.execute(select(table)):
                assert all(marker not in str(value) for value in row)
    assert db.query(Expense).count() == 1


def test_receipt_lone_surrogate_is_rejected(db, headers):
    text = "WARUNG\x00\ud800\x85UJI\nBerhasil\nTotal\tRp25.000"
    response = client.post(PATH, headers={**headers, "Content-Type": "application/json"},
                           content=json.dumps({**EXAMPLE, "text": text}))
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert db.query(Expense).count() == 0


def test_receipt_controls_are_safe_to_store_and_return(db, headers):
    response = send(headers, text="WARUNG \x00\x85UJI\nBerhasil\nTotal\tRp25.000")
    assert response.status_code == 201
    row = db.scalars(select(Expense)).one()
    assert response.json()["merchant"] == row.merchant == "WARUNG UJI"
    assert response.json()["amount"] == row.amount == 25000


@pytest.mark.parametrize("prefix", [
    "Sukses\nWARUNG UJI\nREF\tUND",
    "Sukses\nWARUNG UJI - GA\tGAL",
    "Sukses\nWARUNG UJI PEN\x85DING",
    "Sukses\nWARUNG UJI CAN\rCELLED",
    "QRIS BERHASIL\nWARUNG UJI TRANS\tFER",
    "QRIS BERHASIL\nWARUNG UJI PAYL\tATER",
    "QRIS BERHASIL\nWARUNG UJI SALDO MAS\tUK",
    "QRIS BERHASIL\nMerchant: Pela\x00nggan - Nira",
    "Sukses\nWARUNG\tUJI",
    "Sukses\nWARUNG\x00UJI",
])
def test_controls_splitting_words_require_review(db, headers, prefix):
    response = send(headers, text=prefix + "\nTotal Rp25.000")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "amount_not_found"
    assert db.query(Expense).count() == 0


@pytest.mark.parametrize("order", [(1, 2), (2, 1)])
def test_duplicate_breaks_creation_time_ties_by_id(db, headers, order):
    created_at = utc_now()
    user_id = db.scalar(select(User.id))
    for value in order:
        db.add(Expense(
            id=UUID(int=value), user_id=user_id, request_id=uuid4(), source="manual",
            amount=25000, merchant="WARUNG BU SARI", spent_on=date(2026, 12, 28),
            created_at=created_at,
        ))
    db.commit()
    response = send(headers)
    assert response.status_code == 409
    assert response.json()["expense"]["id"] == str(UUID(int=2))
