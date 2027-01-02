import json
import logging
import subprocess
import sys
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from threading import Barrier
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import Request
from fastapi.testclient import TestClient
from sqlalchemy import DateTime, inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

import main
from auth import create_session, get_or_create_user
from database import engine
from db_helpers import database_time
from models import Feedback, User, utc_now

PATH = "/v1/feedback"
BODY = {"request_id": str(uuid4()), "rating": 5}


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(main.feedback_limit, "clients", OrderedDict())
    with TestClient(main.app, client=("192.0.2.1", 5000)) as client:
        yield client


def test_save_once_across_sessions(client, db, caplog):
    token = create_session(db, get_or_create_user(db, "example"))["token"]
    message = "Catatan pribadi\n" + "😀" * 484
    assert len(message) == 500
    start = utc_now()
    for headers, rating, value in [
        ({}, 5, message),
        ({"Authorization": "Bearer " + token}, 1, "beda"),
        ({"Authorization": "broken"}, 2, "lain"),
    ]:
        response = client.post(PATH, headers=headers, json={
            **BODY, "rating": rating, "text": value, "device": {"name": "ignored"}, "user_id": 7,
        })
        assert response.status_code == 201
        assert response.json() == {"request_id": BODY["request_id"]}
    query = text("SELECT * FROM feedback").columns(created_at=DateTime(timezone=True))
    row = db.execute(query).mappings().one()
    assert set(row) == {"request_id", "rating", "text", "created_at"}
    assert row["text"] == message and row["rating"] == 5
    assert start <= database_time(row["created_at"]) <= utc_now()
    assert "Catatan pribadi" not in caplog.text and token not in caplog.text
    assert client.get(PATH).status_code == 405


def test_no_text(client, db):
    for extra in [{}, {"text": None}, {"text": ""}, {"text": " \t\n\u2003"}]:
        response = client.post(PATH, json={"request_id": str(uuid4()), "rating": 1, **extra})
        assert response.status_code == 201
    assert db.execute(text("SELECT rating, text FROM feedback")).all() == [(1, None)] * 4


@pytest.mark.parametrize("changes, field", [
    *[({"rating": value}, "rating") for value in (0, 6, True, False, "5", 5.0, None)],
    *[({"request_id": value}, "request_id") for value in ("bad", 1, None)],
    *[({"text": value}, "text") for value in ("😀" * 501, "a\0b", 5, False)],
])
def test_invalid_fields(client, changes, field):
    response = client.post(PATH, json={**BODY, **changes})
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    assert list(error["fields"]) == [field]


def test_long_text_has_feedback_message(client):
    response = client.post(PATH, json={**BODY, "text": "x" * 501})
    assert response.status_code == 422
    assert response.json()["error"]["fields"]["text"] == (
        "Isi masukan maksimal 500 karakter tanpa karakter NUL."
    )


def test_invalid_body(client, db, caplog):
    response = client.post(PATH, json={})
    assert response.status_code == 422
    assert set(response.json()["error"]["fields"]) == {"request_id", "rating"}
    prefix = json.dumps(BODY)[:-1]
    for suffix in ['"extra":NaN}', '"x":{"a":1,"a":2}}', r'"text":"\ud800"}',
                   r'"text":"\udfff"}', '"rating":1}', '"text":"Rahasia"']:
        response = client.post(PATH, content=prefix + "," + suffix)
        assert response.status_code == 422
        assert response.json()["error"]["code"] == "validation_error"
        assert "Rahasia" not in response.text
    assert "Rahasia" not in caplog.text
    raw = json.dumps(BODY).ljust(128 * 1024)
    response = client.post(PATH, content=raw + " ")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert db.scalar(text("SELECT count(*) FROM feedback")) == 0
    assert client.post(PATH, content=raw).status_code == 201


def test_concurrent_save(client, db):
    barrier = Barrier(2)

    def submit():
        barrier.wait(timeout=5)
        return client.post(PATH, json=BODY).status_code

    with ThreadPoolExecutor(2) as pool:
        results = [pool.submit(submit) for _ in range(2)]
        assert [result.result() for result in results] == [201, 201]
    assert db.scalar(text("SELECT count(*) FROM feedback")) == 1


def test_releases_connection_before_response(db):
    observed = []

    async def check_connection(scope, receive, send):
        async def check(message):
            if message["type"] == "http.response.start":
                observed.append(engine.pool.checkedout())
                with engine.connect() as connection:
                    observed.append(connection.scalar(text("SELECT count(*) FROM feedback")))
            await send(message)

        await main.app(scope, receive, check)

    with TestClient(check_connection) as client:
        for _ in range(2):
            assert client.post(PATH, json=BODY).status_code == 201
    assert observed == [0, 1, 0, 1]


def test_separate_limits(client, monkeypatch):
    now = 0
    monkeypatch.setattr(main.feedback_limit, "clock", lambda: now)
    monkeypatch.setattr(main, "read_limit", main.ReadLimit(clock=lambda: now))
    receipt = {"text": "contoh", "today": "2026-12-28"}
    for _ in range(9):
        assert client.post(PATH, json=BODY).status_code == 201
    for _ in range(60):
        assert client.post(main.READ_PATH, json=receipt).status_code == 200
    limited = client.post(main.READ_PATH, json=receipt)
    assert limited.status_code == 429
    assert client.post(PATH, json=BODY).status_code == 201
    response = client.post(PATH, json=BODY)
    assert response.status_code == 429
    assert response.json() == limited.json()
    assert response.headers["Retry-After"] == "60"
    with TestClient(main.app, client=("192.0.2.2", 5000)) as other:
        assert other.post(PATH, json=BODY).status_code == 201
    now = 60
    assert client.post(PATH, json=BODY).status_code == 201


def test_limit_before_body(client, monkeypatch):
    for _ in range(10):
        assert client.post(PATH, json=BODY).status_code == 201
    monkeypatch.setattr(Request, "body", lambda self: pytest.fail("read a blocked body"))
    response = client.post(PATH, content="x" * 150000)
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "too_many_requests"


def test_migration_and_constraints(db):
    config = Config("alembic.ini")
    db.add(User(google_sub="existing"))
    db.commit()
    command.downgrade(config, "3e6066f5d814")
    assert "feedback" not in inspect(engine).get_table_names()
    command.upgrade(config, "head")
    assert db.scalar(text("SELECT google_sub FROM users")) == "existing"
    insert = text("INSERT INTO feedback (request_id, rating, created_at) VALUES (:id, :n, CURRENT_TIMESTAMP)")
    key = uuid4().hex
    db.execute(insert, {"id": key, "n": 3})
    db.commit()
    for request_id, rating in [(key, 4), (uuid4().hex, 0), (uuid4().hex, 6)]:
        with pytest.raises(IntegrityError):
            db.execute(insert, {"id": request_id, "n": rating})
        db.rollback()


def run_feedback(*args):
    return subprocess.run(
        [sys.executable, "-m", "feedback", *args], capture_output=True, text=True,
    )


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Memerlukan autentikasi PostgreSQL.")
def test_feedback_connection_error(monkeypatch):
    user, password = f"uji_{uuid4().hex}", uuid4().hex
    url = engine.url.set(username=user, password=password)
    monkeypatch.setenv("DATABASE_URL", url.render_as_string(hide_password=False))
    result = run_feedback()
    assert result.returncode != 0
    assert password not in result.stdout + result.stderr
    assert user in result.stderr


@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="Memerlukan pg_terminate_backend.")
def test_disconnect_during_statement_hides_details(db):
    with pytest.raises(DBAPIError) as error:
        db.execute(text("SELECT pg_terminate_backend(pg_backend_pid())"))
    assert error.value.connection_invalidated
    original = error.value.orig
    assert original.args == (type(original).__name__,)


@pytest.mark.parametrize("args", [
    ("--limit", "0"), ("--limit", "-1"), ("--limit", "1.5"),
    ("--limit", "1001"), ("--limit", "9223372036854775808"),
    ("--limit",), ("--wrong",), ("--lim", "1"),
])
def test_invalid_command_arguments(args):
    result = run_feedback(*args)
    assert result.returncode == 2
    assert result.stderr == (
        "Gunakan uv run python -m feedback [--limit JUMLAH]. JUMLAH harus bilangan bulat 1 sampai 1000.\n"
    )


def test_feedback_command(db):
    help_result = run_feedback("--help")
    assert help_result.returncode == 0
    assert "--limit" in help_result.stdout
    assert "Belum ada masukan" in run_feedback().stdout
    for i in range(21):
        message = f"Pesan {i}\n\r\x1b[31m\x85\u2028\u202e" if i else None
        db.add(Feedback(
            request_id=uuid4(), rating=4, text=message, created_at=datetime(2026, 12, 1, i, tzinfo=UTC),
        ))
    db.commit()
    result = run_feedback()
    assert result.returncode == 0
    lines = result.stdout.splitlines()
    assert len(lines) == 20
    assert "2026-12-01T20:00:00+00:00" in lines[0] and "4/5" in lines[0]
    for i, line in enumerate(lines):
        assert f"Pesan {20-i}\\n" in line
        assert line.isprintable()
    assert run_feedback("--limit", "1").stdout.splitlines() == lines[:1]
    assert len(run_feedback("--limit", "21").stdout.splitlines()) == 21
    assert len(run_feedback("--limit", "1000").stdout.splitlines()) == 21
    assert db.scalar(text("SELECT count(*) FROM feedback")) == 21


def test_feedback_access_log_privacy():
    logger = logging.getLogger("uvicorn.access")

    def allowed(path):
        record = logger.makeRecord(
            logger.name, logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
            ("192.0.2.1:1234", "POST", path, "1.1", 201), None,
        )
        return logger.filter(record)

    assert not allowed(PATH)
    assert not allowed(PATH + "?extra=1")
    assert not allowed("/v1/%66eedback")
    assert allowed("/v1/expenses")
    assert allowed(PATH + "-other")
