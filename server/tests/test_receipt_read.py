import json
import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from random import Random
from uuid import uuid4

import pytest
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import func, select

import main
from auth import create_session, get_or_create_user
from database import Base
from models import LoginSession, utc_now

PATH = "/v1/receipts/read"
PAID = "Pembayaran QRIS Berhasil\nKedai Biru\n"
BODY = {"text": PAID + "27 Des 2026\nTotal Rp25.000", "today": "2026-12-28"}
CLEAR = {"is_clear": True, "amount": 25000, "merchant": "Kedai Biru", "spent_on": "2026-12-27"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(main, "read_limit", main.ReadLimit())
    with TestClient(main.app, client=("192.0.2.1", 5000)) as client:
        yield client


def test_ignores_authorization_and_extra_fields(client, db):
    session = create_session(db, get_or_create_user(db, "example"))
    db.scalar(select(LoginSession)).expires_at = utc_now() - timedelta(days=1)
    db.commit()
    for headers in ({}, {"Authorization": "broken"}, {"Authorization": "Bearer " + session["token"]}):
        response = client.post(PATH, headers=headers, json={
            **BODY, "request_id": "ignored", "allow_duplicate": 1, "extra": [{"x": 1}, {"x": 2}],
        })
        assert response.status_code == 200
        assert response.json() == CLEAR


def test_validation_and_limits(client):
    for body, fields in [
        ({}, {"text", "today"}), ({"today": BODY["today"]}, {"text"}),
        ({"text": "a"}, {"today"}), ({"text": 1, "today": 1}, {"text", "today"}),
        ({**BODY, "today": "2026-02-29"}, {"today"}), ({**BODY, "today": "20261228"}, {"today"}),
        ({**BODY, "text": " \t\u2003"}, {"text"}), ({**BODY, "text": "x" * 10001}, {"text"}),
    ]:
        response = client.post(PATH, json=body)
        assert response.status_code == 422
        assert set(response.json()["error"]["fields"]) == fields

    prefix = json.dumps(BODY).encode()[:-1]
    for extra in [b'"text":"x"', b'"x":{"a":1,"a":2}', b'"x":NaN', b'"x":[Infinity]',
                  br'"x":"\ud800"', b'"x":"\xff"']:
        response = client.post(PATH, content=prefix + b"," + extra + b"}")
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "validation_error"

    raw = json.dumps({**BODY, "text": "😀" * 10000}).ljust(128 * 1024)
    assert client.post(PATH, content=raw).status_code == 200
    assert client.post(PATH, content=raw + " ").status_code == 422


@pytest.mark.parametrize("text, amount, shop, day", [
    (BODY["text"] + "\nTotal Rp30.000", None, "Kedai Biru", "2026-12-27"),
    ("Pembayaran QRIS Berhasil\nMerchant: Kedai Biru\n27 Des 2026\nTotal Rp1\nTotal Rp2",
     None, "Kedai Biru", "2026-12-27"),
    (PAID + "Total Rp0", None, "Kedai Biru", None),
    (PAID + "Total Rp1.000.000.001", None, "Kedai Biru", None),
    (PAID + "Nominal Rp20.000\nTotal Rp25.000", None, "Kedai Biru", None),
    (PAID + "Subtotal 20.000\nBiaya 1.000\nTotal 25.000", None, "Kedai Biru", None),
    (PAID + "Total 25.000\nTunai 30.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nNo. Ref Rp10.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nCatatan Rp2.000", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nKode unik 123", None, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nBaris asing", 25000, "Kedai Biru", None),
    (BODY["text"] + "\nMerchant: Toko Hijau", 25000, None, "2026-12-27"),
    ("Transfer berhasil\nPenerima: Rani\nTotal Rp25.000", 25000, None, None),
    (BODY["text"] + "\nTanggal transaksi 26 Des 2026", 25000, "Kedai Biru", None),
    (BODY["text"] + "\nTanggal 31 Nov 2026", 25000, "Kedai Biru", None),
    (BODY["text"] + "\n31/11/2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nExp|date\n2026-10-31", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\n30 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Total Rp25.000\nTanggal cetak 27 Des 2026", 25000, "Kedai Biru", None),
    (PAID + "Ref\x00erensi\nNominal\nSaldo\n10000\nRp25.000\nRp10.000", None, "Kedai Biru", None),
    (PAID + "Ref\x00erensi\n28-Des-26\nTotal Rp25.000", 25000, "Kedai Biru", None),
    ("?", None, None, None),
])
def test_only_reliable_fields(client, text, amount, shop, day):
    response = client.post(PATH, json={**BODY, "text": text})
    assert response.status_code == 200
    assert response.json() == {
        "is_clear": False, "amount": amount, "merchant": shop, "spent_on": day,
    }


def test_read_matches_save(client, db):
    session = create_session(db, get_or_create_user(db, "example"))
    headers = {"Authorization": "Bearer " + session["token"]}
    random = Random(36)
    texts = ["Pembayaran QRIS Berhasil\nTotal Rp1", PAID + "Total Rp1.000.000.000\n29 Des 2026"]
    for _ in range(40):
        total = random.randint(1, 1000000000)
        extra = random.choice(["", "\nTotal Rp500", "\n30 Des 2026", "\nBiaya admin Rp0"])
        texts.append(PAID + f"Total Rp{total}" + extra)
    for text in texts:
        body = {**BODY, "text": text}
        read = client.post(PATH, json=body)
        save = client.post("/v1/receipts", headers=headers, json={
            **body, "request_id": str(uuid4()), "allow_duplicate": True,
        })
        assert read.status_code == 200
        assert save.status_code in (201, 422)
        result = read.json()
        assert result.pop("is_clear") is (save.status_code == 201)
        if save.status_code == 201:
            assert result == {key: save.json()[key] for key in ("amount", "merchant", "spent_on")}
        else:
            assert save.json()["error"]["code"] == "amount_not_found"


def test_no_storage_or_leaks(client, db, caplog, monkeypatch):
    def counts():
        return {table.name: db.scalar(select(func.count()).select_from(table))
                for table in Base.metadata.sorted_tables}

    def fail_read(text, **kwargs):
        raise RuntimeError(text)

    before = counts()
    caplog.set_level(logging.DEBUG)
    marker = "PRIVATE-READ-MARKER"
    body = {**BODY, "text": BODY["text"] + "\nNo. Ref " + marker}
    ok = client.post(PATH, json=body)
    unclear = client.post(PATH, json={**BODY, "text": marker})
    invalid = client.post(PATH, json={**body, "today": None})
    broken = client.post(PATH, content='{"text":"' + marker + '",')
    monkeypatch.setattr("expenses.read_receipt", fail_read)
    failed = client.post(PATH, json=body)
    assert ok.json() == CLEAR
    assert unclear.status_code == 200
    assert invalid.status_code == broken.status_code == 422
    assert failed.status_code == 500
    assert failed.json()["error"]["code"] == "server_error"
    assert counts() == before
    assert marker not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    for response in (ok, unclear, invalid, broken, failed):
        assert marker not in response.text


def test_rolling_limit_before_body(client, monkeypatch):
    now = 0
    monkeypatch.setattr(main, "read_limit", main.ReadLimit(clock=lambda: now))
    assert client.post(PATH, content="{").status_code == 422
    now = 10
    for i in range(59):
        headers = {"X-Forwarded-For": f"192.0.2.{i}"}
        assert client.post(PATH, json=BODY, headers=headers).status_code == 200

    with monkeypatch.context() as patch:
        patch.setattr(Request, "body", lambda self: pytest.fail("read a blocked body"))
        blocked = client.post(PATH, content="x" * 150000)
    assert blocked.status_code == 429
    assert blocked.headers["Retry-After"] == "50"
    assert blocked.json() == {"error": {
        "code": "too_many_requests", "message": "Terlalu banyak permintaan. Coba lagi sebentar lagi, ya.",
    }}
    other = TestClient(main.app, client=("192.0.2.2", 5000))
    assert other.post(PATH, json=BODY).status_code == 200
    assert client.get(PATH).status_code == 405
    assert client.post("/v1/receipts", json=BODY).status_code == 401
    assert client.get("/health").status_code == 200
    now = 59.9
    assert client.post(PATH, json=BODY).headers["Retry-After"] == "1"
    now = 60
    assert client.post(PATH, json=BODY).status_code == 200
    assert client.post(PATH, json=BODY).headers["Retry-After"] == "10"


def test_parallel_requests_and_bounded_memory():
    now = 0
    limit = main.ReadLimit(clock=lambda: now, max_clients=2)
    with ThreadPoolExecutor(max_workers=12) as pool:
        waits = list(pool.map(limit.retry_after, ["192.0.2.1"] * 100))
    assert waits.count(0) == 60
    assert waits.count(60) == 40
    now = 10
    assert limit.retry_after("192.0.2.2") == 0
    for i in range(3, 250):
        assert limit.retry_after(f"192.0.2.{i}") == 50
    assert limit.retry_after("192.0.2.1") == 50
    assert limit.retry_after("192.0.2.2") == 0
    now = 60
    assert limit.retry_after("192.0.2.3") == 0
