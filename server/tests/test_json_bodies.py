import json
import logging
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from auth import create_session, get_or_create_user
from main import app
from models import Expense

client = TestClient(app)
EXPENSES = "/v1/expenses"
RECEIPTS = "/v1/receipts"
MARKER = "000000123456"
PURCHASE = {"amount": 4700, "merchant": "Toko 😀", "spent_on": "2024-02-29"}
RECEIPT = {
    "text": f"Pembayaran QRIS Lunas\nTotal Rp4.700\nNo. Ref {MARKER}",
    "today": "2024-02-29",
}


@pytest.fixture
def headers(db):
    session = create_session(db, get_or_create_user(db, "user-a"))
    return {"Authorization": "Bearer " + session["token"], "Content-Type": "application/json"}


@pytest.mark.parametrize("route", ["manual", "receipt", "edit"])
@pytest.mark.parametrize("extra", [
    b'"extra":NaN', b'"extra":Infinity', b'"extra":-Infinity',
    b'"extra":[{"x":NaN}]', b'"extra":{"x":[Infinity]}', b'"extra":[[-Infinity]]',
    b'"extra":{"x":1,"x":1}', br'"extra":1,"\u0065xtra":2',
    br'"extra":"\ud800"', br'"extra":"\udfff"', b'"extra":"\xff"',
    pytest.param(b'"extra":' + b'9' * 5000, id="huge-integer"),
    pytest.param(b'"extra":' + b'[' * 1500 + b']' * 1500, id="deep-array"),
])
def test_bad_json_then_corrected_retry(db, headers, route, extra, caplog):
    caplog.set_level(logging.DEBUG)
    path = RECEIPTS if route == "receipt" else EXPENSES
    body = dict(RECEIPT if route == "receipt" else PURCHASE)
    if route == "edit":
        saved = client.post(path, headers=headers, json={
            **PURCHASE, "amount": 1, "request_id": str(uuid4()),
        })
        path += "/" + saved.json()["id"]
    else:
        body["request_id"] = str(uuid4())

    send = client.patch if route == "edit" else client.post
    raw = json.dumps({**body, "private": MARKER}).encode()
    failed = send(path, headers=headers, content=raw[:-1] + b',' + extra + b'}')
    assert failed.status_code == 422
    assert failed.json()["error"]["code"] == "validation_error"
    assert MARKER not in failed.text and MARKER not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)
    assert db.scalars(select(Expense.amount)).all() == ([1] if route == "edit" else [])

    # The same names in different objects and quoted constants are valid.
    valid = {**body, "extra": [{"x": "NaN"}, {"x": "Infinity"}, {"x": "-Infinity"}]}
    retry = send(path, headers=headers, content=json.dumps(valid))
    assert retry.status_code == (200 if route == "edit" else 201)
    assert retry.json()["amount"] == 4700
    assert retry.json()["spent_on"] == "2024-02-29"
    assert db.scalars(select(Expense.amount)).all() == [4700]


@pytest.mark.parametrize("number", ["1e309", "-1e309", "1e9999", "-1e9999"])
def test_large_exponents_in_ignored_fields(db, headers, number):
    extra = ',"extra":NUMBER,"nested":[{"x":NUMBER}]}'.replace("NUMBER", number)

    def post(path, body):
        raw = json.dumps({**body, "request_id": str(uuid4())})[:-1] + extra
        saved = client.post(path, headers=headers, content=raw)
        assert saved.status_code == 201
        assert saved.json()["amount"] == 4700
        return saved.json()["id"]

    post(RECEIPTS, RECEIPT)
    expense_id = post(EXPENSES, PURCHASE)
    edited = client.patch(
        f"{EXPENSES}/{expense_id}", headers=headers, content='{"amount":2' + extra,
    )
    assert edited.status_code == 200
    assert db.execute(select(Expense.source, Expense.amount).order_by(Expense.source)).all() == [
        ("manual", 2), ("receipt", 4700),
    ]


@pytest.mark.parametrize("number", ["1e309", "-1e309", "1e9999", "-1e9999"])
def test_large_exponents_in_amount(db, headers, number):
    body = {**PURCHASE, "request_id": str(uuid4())}
    raw = json.dumps({**body, "amount": None}).replace("null", number)
    post = client.post(EXPENSES, headers=headers, content=raw)
    assert db.query(Expense).count() == 0
    saved = client.post(EXPENSES, headers=headers, json=body)
    edit = client.patch(f"{EXPENSES}/{saved.json()['id']}", headers=headers, content=raw)
    for response in (post, edit):
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "validation_error"
        assert response.json()["error"]["fields"]["amount"]
    assert db.scalars(select(Expense.amount)).all() == [4700]


@pytest.mark.parametrize("first", [True, False])
@pytest.mark.parametrize("route, field", [
    ("manual", "amount"), ("edit", "amount"), ("manual", "request_id"), ("receipt", "request_id"),
])
def test_duplicate_known_key_in_either_order(db, headers, route, field, first):
    path = RECEIPTS if route == "receipt" else EXPENSES
    body = {**(RECEIPT if path == RECEIPTS else PURCHASE), "request_id": str(uuid4())}
    if route == "edit":
        saved = client.post(path, headers=headers, json={**body, "amount": 2})
        path += "/" + saved.json()["id"]
        body = {"amount": 4700}
    send = client.patch if route == "edit" else client.post
    original = json.dumps(body)[1:-1]
    duplicate = json.dumps({field: 1 if field == "amount" else str(uuid4())})[1:-1]
    parts = [duplicate, original] if first else [original, duplicate]
    failed = send(path, headers=headers, content="{" + ",".join(parts) + "}")
    assert failed.status_code == 422
    assert failed.json()["error"]["code"] == "validation_error"
    assert db.scalars(select(Expense.amount)).all() == ([2] if route == "edit" else [])
    retry = send(path, headers=headers, json=body)
    assert retry.status_code == (200 if route == "edit" else 201)
    assert retry.json()["amount"] == 4700


def test_invalid_json_after_login_and_ownership_only(headers):
    raw = '{"amount":1,"amount":2,"extra":NaN}'
    unknown = f"{EXPENSES}/{uuid4()}"
    for send, path in [(client.post, EXPENSES), (client.post, RECEIPTS), (client.patch, unknown)]:
        assert send(path, content=raw).status_code == 401
    assert client.patch(unknown, headers=headers, content=raw).status_code == 404
