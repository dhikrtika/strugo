import json
import logging
import secrets
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from threading import Barrier, Event
from time import perf_counter
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

import anyio
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from google.auth import crypt, jwt
from google.auth.exceptions import TransportError
from google.auth.transport.requests import Request
from pydantic import ValidationError
from sqlalchemy import event, insert

import auth
from config import Settings, settings
from database import engine
from google_certs import GoogleCertificates
from main import app
from models import Budget, Expense, LoginSession, User, utc_now

client = TestClient(app)


@pytest.mark.parametrize("value", ["", " ", " leading", "trailing\n", "two\twords"])
def test_invalid_google_client_id(monkeypatch, value):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", value)
    with pytest.raises(ValidationError, match="GOOGLE_CLIENT_ID"):
        Settings(_env_file=None)


def test_example_google_client_id(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "contoh-client-id")
    assert Settings(_env_file=None).google_client_id == "contoh-client-id"


def make_google_keys(key_id):
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "test")])
    now = utc_now()
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(1)
        .not_valid_before(now - timedelta(days=1))
        .not_valid_after(now + timedelta(days=1))
        .sign(key, hashes.SHA256())
    )
    pem = cert.public_bytes(serialization.Encoding.PEM).decode()
    return crypt.RSASigner(key, key_id), {key_id: pem}


@pytest.fixture(scope="module")
def google_keys():
    return make_google_keys("test-key")


@pytest.fixture(autouse=True)
def fake_download(monkeypatch, google_keys):
    monkeypatch.setattr(auth, "certificates", GoogleCertificates())
    _, certs = google_keys
    response = SimpleNamespace(status=200, data=json.dumps(certs).encode(), headers={})
    fetch = Mock(return_value=response)

    def download(self, url, method, timeout):
        assert method == "GET"
        assert 0 < timeout <= 10
        return fetch()

    monkeypatch.setattr(Request, "__call__", download)
    return fetch


@pytest.fixture
def google_token(google_keys):
    signer, _ = google_keys

    def sign(key_id=None, signer=signer, **claims):
        now = int(utc_now().timestamp())
        payload = {
            "iss": "https://accounts.google.com",
            "aud": settings.google_client_id,
            "iat": now - 60,
            "exp": now + 3600,
            "sub": "user-a",
        }
        return jwt.encode(signer, payload | claims, key_id=key_id).decode()

    return sign


def login(token, **extra):
    return client.post("/v1/auth/google", json={"id_token": token, **extra})


def test_maximum_token_with_extra_fields_at_body_limit(db, google_token):
    # Every three bytes of padding add four base64 characters.
    padding = (10000 - len(google_token(padding=""))) * 3 // 4
    token = google_token(padding="x" * padding)
    assert len(token) == 10000
    body = json.dumps({"id_token": token, "extra": 123, "sub": "ignored"}).encode()
    response = client.post(
        "/v1/auth/google",
        content=body.ljust(128 * 1024),
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 200


def test_health_while_login_waits_for_google(db, google_token, monkeypatch):
    waiting = Event()
    release = Event()
    download = Request.__call__

    def slow_download(*args, **kwargs):
        waiting.set()
        assert release.wait(5)
        return download(*args, **kwargs)

    monkeypatch.setattr(Request, "__call__", slow_download)
    with TestClient(app) as shared, ThreadPoolExecutor(max_workers=2) as pool:
        # A single login occupies the only sync worker in this test server.
        shared.portal.call(anyio.to_thread.current_default_thread_limiter).total_tokens = 1
        body = {"id_token": google_token()}
        pending = pool.submit(shared.post, "/v1/auth/google", json=body)
        try:
            assert waiting.wait(2)
            health = pool.submit(shared.get, "/health").result(timeout=2)
            assert health.json() == {"status": "ok"}
        finally:
            release.set()
        assert pending.result().status_code == 200


def database_time(value):
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value


def test_database_time_preserves_the_instant():
    expected = datetime.fromisoformat("2027-01-27T05:00:00Z")
    assert database_time(datetime.fromisoformat("2027-01-27T13:00:00+08:00")) == expected
    assert database_time(datetime(2027, 1, 27, 5)) == expected


def test_login_uses_32_random_bytes(db, google_token):
    expected = secrets.token_urlsafe(32)
    with patch("secrets.token_urlsafe", return_value=expected) as generate:
        response = login(google_token())

    generate.assert_called_once_with(32)
    assert response.json()["token"] == expected


def test_login_waits_for_google_before_database_checkout(db, google_token, monkeypatch):
    calls = []
    download = Request.__call__

    def track_download(*args, **kwargs):
        response = download(*args, **kwargs)
        calls.append("google")
        return response

    def checkout(*args):
        calls.append("database")

    monkeypatch.setattr(Request, "__call__", track_download)
    event.listen(engine, "checkout", checkout)
    try:
        response = login(google_token())
    finally:
        event.remove(engine, "checkout", checkout)

    assert response.status_code == 200
    assert calls[0] == "google"
    assert "database" in calls


def test_successful_login_does_not_log_tokens(db, google_token, caplog):
    caplog.set_level(logging.DEBUG)
    token = google_token()
    response = login(token)

    assert response.status_code == 200
    assert token not in caplog.text
    assert response.json()["token"] not in caplog.text


def test_login_saves_only_hash_and_expires_in_30_days(db, google_token):
    before = utc_now()
    response = login(google_token(), sub="from-app", user_id=123)
    after = utc_now()

    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert set(body) == {"token", "expires_at"}
    assert len(body["token"]) >= 43
    assert body["expires_at"].endswith("Z")
    expires = datetime.fromisoformat(body["expires_at"])
    assert before + timedelta(days=30) <= expires <= after + timedelta(days=30)

    user = db.query(User).one()
    session = db.query(LoginSession).one()
    assert user.google_sub == "user-a"
    assert session.user_id == user.id
    assert session.token_hash == sha256(body["token"].encode()).hexdigest()
    assert database_time(session.expires_at) == expires


def test_login_cleans_up_across_users(db, google_token, monkeypatch):
    now = utc_now()
    monkeypatch.setattr(auth, "utc_now", lambda: now)
    first, other = User(google_sub="user-a"), User(google_sub="user-b")
    db.add_all([first, other])
    db.flush()
    for user, key, seconds in [
        (first, "expired", -1),
        (other, "boundary", 0),
        (first, "soon", 1),
        (first, "later", 600),
        (other, "valid", 60),
    ]:
        db.add(LoginSession(
            user_id=user.id, token_hash=key, expires_at=now + timedelta(seconds=seconds)
        ))
    db.add(Budget(user_id=other.id, month="2026-12", amount=1500000))
    db.add(Expense(
        user_id=other.id, request_id=uuid4(), amount=12000,
        spent_on=now.date(), source="manual",
    ))
    db.commit()

    response = login(google_token())
    assert response.status_code == 200
    assert {row.token_hash for row in db.query(LoginSession)} == {
        "soon", "later", "valid", auth.hash_token(response.json()["token"]),
    }
    assert {user.google_sub for user in db.query(User)} == {"user-a", "user-b"}
    assert db.query(Budget).one().amount == 1500000
    assert db.query(Expense).one().amount == 12000


def seed_expired_sessions(db, count):
    user = User(google_sub="user-a")
    db.add(user)
    db.flush()
    expired = utc_now() - timedelta(days=1)
    db.execute(
        insert(LoginSession),
        [
            {"user_id": user.id, "token_hash": str(i), "expires_at": expired}
            for i in range(count)
        ],
    )
    db.commit()


def test_login_clears_expired_sessions_in_batches(db, google_token):
    seed_expired_sessions(db, 101)
    # The first row expired last, so it must survive the first batch.
    db.query(LoginSession).filter_by(token_hash="0").one().expires_at = (
        utc_now() - timedelta(hours=1)
    )
    db.commit()
    token = google_token()
    expired = db.query(LoginSession).filter(LoginSession.expires_at <= utc_now())
    for remaining in (1, 0):
        assert login(token).status_code == 200
        assert expired.count() == remaining
        if remaining:
            assert expired.one().token_hash == "0"


def test_login_cleanup_uses_expiry_index(db, google_token):
    plan = []

    def explain_cleanup(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("DELETE FROM login_sessions"):
            rows = cursor.connection.execute("EXPLAIN QUERY PLAN " + statement, parameters)
            plan.extend(row[3] for row in rows)

    event.listen(engine, "before_cursor_execute", explain_cleanup)
    try:
        assert login(google_token()).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", explain_cleanup)

    assert any(
        "SEARCH login_sessions" in step and "ix_login_sessions_expires_at" in step
        for step in plan
    ), plan
    assert not any("SCAN login_sessions" in step or "TEMP B-TREE" in step for step in plan)


def test_login_with_10000_expired_sessions(db, google_token):
    seed_expired_sessions(db, 10000)
    token = google_token()
    start = perf_counter()
    response = login(token)
    assert perf_counter() - start < 0.2
    assert response.status_code == 200
    assert db.query(LoginSession).count() == 9901


def test_failed_login_keeps_expired_sessions(db, google_token):
    seed_expired_sessions(db, 1)
    assert_login_failed(login("invalid"))
    expired = db.query(LoginSession).one()
    assert expired.token_hash == "0"

    # Force the new session insert to violate the unique token constraint.
    taken = auth.hash_token("taken")
    db.add(LoginSession(
        user_id=expired.user_id, token_hash=taken, expires_at=utc_now() + timedelta(days=1)
    ))
    db.commit()
    with patch("auth.secrets.token_urlsafe", return_value="taken"):
        assert login(google_token(sub="new-user")).status_code == 500
    assert {row.token_hash for row in db.query(LoginSession)} == {"0", taken}
    assert db.query(User).one().google_sub == "user-a"


def test_concurrent_logins_clean_up_the_same_expired_sessions(db, google_token):
    seed_expired_sessions(db, 2)
    ready = Barrier(2, timeout=5)

    def create_together(db, user):
        ready.wait()
        return auth.create_session(db, user)

    token = google_token()
    with (
        patch("main.create_session", create_together),
        ThreadPoolExecutor(max_workers=2) as pool,
    ):
        first, second = pool.map(login, [token, token])
    assert first.status_code == second.status_code == 200
    assert first.json()["token"] != second.json()["token"]
    assert {row.token_hash for row in db.query(LoginSession)} == {
        auth.hash_token(first.json()["token"]), auth.hash_token(second.json()["token"]),
    }


def test_only_sub_identifies_users(db, google_token):
    first = login(google_token(email="a@example.invalid"))
    second = login(google_token(email="b@example.invalid", iss="accounts.google.com"))
    third = login(google_token(email="b@example.invalid", sub="user-b"))

    assert first.status_code == second.status_code == third.status_code == 200
    assert first.json()["token"] != second.json()["token"]
    assert db.query(User).count() == 2
    user = db.query(User).filter_by(google_sub="user-a").one()
    assert db.query(LoginSession).filter_by(user_id=user.id).count() == 2


def test_two_first_logins_create_one_user(db, google_token, fake_download):
    ready = Barrier(2, timeout=5)

    def wait_for_both(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO users"):
            ready.wait()

    token = google_token()
    event.listen(engine, "before_cursor_execute", wait_for_both)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second = pool.map(login, [token, token])
    finally:
        event.remove(engine, "before_cursor_execute", wait_for_both)

    assert first.status_code == second.status_code == 200
    fake_download.assert_called_once()
    assert db.query(User).count() == 1
    assert db.query(LoginSession).count() == 2


def assert_login_failed(response):
    assert response.status_code == 401
    error = response.json()["error"]
    assert error["code"] == "google_login_failed"
    assert error["message"]
    assert "fields" not in error


def test_unreadable_header_skips_download(fake_download):
    assert_login_failed(login("a.b.c"))
    assert_login_failed(login("bm90LWpzb24.e30.AAAA"))
    fake_download.assert_not_called()


def test_reuse_certificates_but_verify_each_token(db, google_token, fake_download):
    assert login(google_token()).status_code == 200
    assert_login_failed(login(google_token(aud="wrong")))
    assert login(google_token(sub="user-b")).status_code == 200
    fake_download.assert_called_once()


@pytest.mark.parametrize(
    "policy, lifetime",
    [
        ("", 3600),
        ("public, max-age=7200", 3600),
        ("public, max-age=45", 45),
        ("max-age=0", 0),
        ("no-store", 0),
    ],
)
def test_certificates_expire(db, google_token, fake_download, policy, lifetime):
    fake_download.return_value.headers["Cache-Control"] = policy
    token = google_token()
    with patch("google_certs.monotonic", return_value=100) as clock:
        assert login(token).status_code == 200
        if lifetime:
            clock.return_value = 100 + lifetime - 1
            assert login(token).status_code == 200
            fake_download.assert_called_once()
        clock.return_value = 100 + lifetime
        assert login(token).status_code == 200
        assert fake_download.call_count == 2


@patch("google_certs.monotonic", return_value=100)
def test_refresh_for_new_key_only_once_per_minute(
    clock, db, google_keys, google_token, fake_download
):
    _, certs = google_keys
    assert login(google_token()).status_code == 200
    signer, new_certs = make_google_keys("new-key")
    rotated = {**certs, **new_certs}
    fake_download.return_value = SimpleNamespace(
        status=200, data=json.dumps(rotated).encode(), headers={}
    )
    assert login(google_token(signer=signer)).status_code == 200
    assert_login_failed(login(google_token(key_id="new-key")))
    for key in ["junk-1", "junk-2"]:
        assert_login_failed(login(google_token(key_id=key)))
    assert fake_download.call_count == 2
    clock.return_value += 60
    assert_login_failed(login(google_token(key_id="junk-3")))
    assert fake_download.call_count == 3


def test_refresh_does_not_block_cached_logins(db, google_token, fake_download):
    known = google_token()
    assert login(known).status_code == 200
    started = Event()
    release = Event()

    def slow_refresh():
        started.set()
        assert release.wait(3)
        raise TransportError("offline")

    fake_download.side_effect = slow_refresh
    with ThreadPoolExecutor(max_workers=3) as pool:
        refresh = pool.submit(login, google_token(key_id="unknown"))
        try:
            assert started.wait(1)
            good = pool.submit(login, known)
            junk = pool.submit(login, google_token(key_id="another"))
            assert good.result(timeout=1).status_code == 200
            assert_login_failed(junk.result(timeout=1))
        finally:
            release.set()
        assert_login_failed(refresh.result(timeout=1))
    assert fake_download.call_count == 2


@patch("google_certs.monotonic", return_value=100)
def test_failed_refresh_keeps_original_expiry(clock, db, google_token, fake_download):
    fake_download.return_value.headers["Cache-Control"] = "max-age=10"
    known = google_token()
    assert login(known).status_code == 200
    fake_download.side_effect = TransportError("offline")
    clock.return_value = 109
    assert_login_failed(login(google_token(key_id="unknown")))
    assert login(known).status_code == 200
    assert_login_failed(login(google_token(key_id="other")))
    assert fake_download.call_count == 2
    clock.return_value = 110
    assert login(known).status_code == 500
    assert fake_download.call_count == 3


@patch("google_certs.monotonic", return_value=100)
def test_expired_during_refresh_is_not_used(clock, db, google_token, fake_download):
    fake_download.return_value.headers["Cache-Control"] = "max-age=1"
    known = google_token()
    assert login(known).status_code == 200

    def offline():
        clock.return_value = 102
        raise TransportError("offline")

    fake_download.side_effect = offline
    assert login(google_token(key_id="unknown")).status_code == 500
    clock.return_value = 106
    assert login(known).status_code == 500
    assert fake_download.call_count == 2
    clock.return_value = 107
    fake_download.side_effect = None
    assert login(known).status_code == 200
    assert fake_download.call_count == 3


def test_ten_logins_share_one_failed_download(google_token, fake_download, monkeypatch):
    ready = Barrier(10, timeout=3)
    started = Event()
    release = Event()
    get = auth.certificates.get
    failures = Mock()

    def simultaneous_get(*args, **kwargs):
        ready.wait()
        try:
            return get(*args, **kwargs)
        except TransportError:
            failures()
            raise

    def slow_failure():
        started.set()
        assert release.wait(3)
        raise TransportError("offline")

    monkeypatch.setattr(auth.certificates, "get", simultaneous_get)
    fake_download.side_effect = slow_failure
    tokens = [google_token(key_id=f"junk-{i}") for i in range(10)]
    with ThreadPoolExecutor(max_workers=10) as pool:
        logins = [pool.submit(login, token) for token in tokens]
        try:
            assert started.wait(2)
            assert not wait(logins, timeout=0.1).done
        finally:
            release.set()
        assert not wait(logins, timeout=1).not_done
    fake_download.assert_called_once()
    assert failures.call_count == 10
    for pending in logins:
        response = pending.result()
        assert response.status_code == 500
        assert response.json()["error"]["code"] == "server_error"


@pytest.mark.parametrize("status", [503, 200])
@patch("google_certs.monotonic", return_value=100)
def test_failed_download_is_retried(clock, db, google_token, fake_download, status):
    data = fake_download.return_value.data if status == 503 else b"invalid"
    bad = SimpleNamespace(status=status, data=data, headers={})
    fake_download.side_effect = [bad, fake_download.return_value]
    token = google_token()
    assert login(token).status_code == 500
    clock.return_value = 104.99
    assert login(token).status_code == 500
    fake_download.assert_called_once()
    clock.return_value = 105
    assert login(token).status_code == 200
    assert fake_download.call_count == 2


def test_bad_signature(db, google_token):
    header, payload, signature = google_token().split(".")
    other_signature = google_token(sub="user-b").split(".")[2]
    assert signature != other_signature
    assert_login_failed(login(f"{header}.{payload}.{other_signature}"))
    assert db.query(User).count() == 0


def test_invalid_characters_after_signature(db, google_token):
    assert_login_failed(login(google_token() + "!!!!"))
    assert db.query(User).count() == 0


def test_google_token_at_expiry(db, google_token):
    assert_login_failed(login(google_token(exp=int(utc_now().timestamp()))))


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "another-client"},
        {"iss": "https://example.invalid"},
        {"exp": 1},
        {"sub": None},
        {"sub": ""},
        {"sub": "bad\x00sub"},
        {"sub": "a" * 256},
    ],
)
def test_reject_invalid_claims(google_token, claims, caplog):
    token = google_token(**claims)
    response = login(token)
    assert_login_failed(response)
    assert token not in response.text + caplog.text


@pytest.mark.parametrize(
    "token",
    [
        "x",
        "fake-google-token",
        "bad.token.xyz",
        "bm90LWpzb24.e30.AAAA",
        "_w.e30.AAAA",
        "x" * 10000,
    ],
    ids=["minimum", "fake", "malformed", "invalid-json", "invalid-utf8", "maximum"],
)
def test_malformed_token_with_valid_length(token, caplog):
    response = login(token)
    assert_login_failed(response)
    if len(token) > 1:
        assert token not in response.text + caplog.text


def test_google_unreachable(monkeypatch, google_token, caplog):
    token = google_token()

    def unavailable(*args, **kwargs):
        raise TransportError(token)

    monkeypatch.setattr(Request, "__call__", unavailable)
    response = login(token)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "server_error"
    assert token not in response.text + caplog.text


@pytest.mark.parametrize("data", [b"not JSON", b"\xff"])
def test_unreadable_google_certificates(monkeypatch, google_token, data):
    def unreadable(*args, **kwargs):
        return SimpleNamespace(status=200, data=data)

    monkeypatch.setattr(Request, "__call__", unreadable)
    response = login(google_token())
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "server_error"


def logout(token):
    return client.delete("/v1/auth/session", headers={"Authorization": f"Bearer {token}"})


@pytest.mark.parametrize("operation", ["login", "logout"])
def test_auth_commit_failure_keeps_original_session(db, google_token, observer, operation):
    token = login(google_token()).json()["token"]
    with observer:
        observer.execute("BEGIN")
        observer.execute("SELECT count(*) FROM login_sessions").fetchone()
        response = login(google_token()) if operation == "login" else logout(token)
        assert response.status_code == 500

    session = db.query(LoginSession).one()
    assert session.token_hash == auth.hash_token(token)


def assert_invalid_session(response):
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    error = response.json()["error"]
    assert error["code"] == "invalid_session"
    assert error["message"]
    assert "fields" not in error


def test_current_user_and_fixed_expiry(db, google_token):
    protected = FastAPI()

    @protected.get("/")
    def current_user(user: User = Depends(auth.get_current_user)):
        return user.google_sub

    login(google_token(sub="other-user"))
    session = login(google_token()).json()
    headers = {"Authorization": "bEaReR  " + session["token"]}
    response = TestClient(protected).get("/", headers=headers)

    assert response.status_code == 200
    assert response.json() == "user-a"
    token_hash = sha256(session["token"].encode()).hexdigest()
    saved = db.query(LoginSession).filter_by(token_hash=token_hash).one()
    expiry = datetime.fromisoformat(session["expires_at"])
    assert database_time(saved.expires_at) == expiry


def test_long_bearer_rejected_before_hash_or_database(db):
    checkout = Mock()
    event.listen(engine, "checkout", checkout)
    try:
        with patch("auth.hash_token", wraps=auth.hash_token) as hash_token:
            assert_invalid_session(logout("a" * 257))
            hash_token.assert_not_called()
            checkout.assert_not_called()

            assert_invalid_session(logout("a" * 256))
            hash_token.assert_called_once_with("a" * 256)
            checkout.assert_called_once()
    finally:
        event.remove(engine, "checkout", checkout)


def test_bad_authorization_keeps_valid_session(db, google_token, caplog):
    token = login(google_token()).json()["token"]
    values = ["", "Bearer", "Bearer unknown", f"Basic {token}", f"Bearer {token} extra"]
    for value in values:
        response = client.delete("/v1/auth/session", headers={"Authorization": value})
        assert_invalid_session(response)
        assert token not in response.text + caplog.text

    duplicate = [("Authorization", f"Bearer {token}"), ("Authorization", "Bearer other")]
    assert_invalid_session(client.delete("/v1/auth/session", headers=duplicate))
    assert_invalid_session(client.delete("/v1/auth/session"))
    assert logout(token).status_code == 204


@pytest.mark.parametrize("seconds", [0, 1])
def test_expired_session(db, google_token, monkeypatch, seconds):
    session = login(google_token()).json()
    expiry = datetime.fromisoformat(session["expires_at"])
    monkeypatch.setattr(auth, "utc_now", lambda: expiry + timedelta(seconds=seconds))
    assert_invalid_session(logout(session["token"]))


def test_logout_only_ends_current_session(db, google_token, monkeypatch):
    first = login(google_token()).json()
    second = login(google_token()).json()
    other = login(google_token(sub="other-user")).json()
    expiry = datetime.fromisoformat(first["expires_at"])
    monkeypatch.setattr(auth, "utc_now", lambda: expiry - timedelta(microseconds=1))

    response = logout(first["token"])
    assert response.status_code == 204
    assert response.content == b""
    assert_invalid_session(logout(first["token"]))
    assert db.query(LoginSession).count() == 2
    assert logout(second["token"]).status_code == 204
    assert db.query(LoginSession).count() == 1
    assert logout(other["token"]).status_code == 204
    assert db.query(LoginSession).count() == 0


@pytest.mark.parametrize("suffix", [
    b',"id_token":"fake-private-token"}',
    b',"extra":{"x":1,"x":2}}',
    b',"extra":NaN}',
    b',"extra":Infinity}',
    b',"extra":-Infinity}',
    b',',
    b',"extra":"\xff"}',
])
def test_invalid_login_json(db, monkeypatch, caplog, suffix):
    verify = Mock(return_value="user-a")
    monkeypatch.setattr("main.verify_google_token", verify)
    response = client.post(
        "/v1/auth/google", content=b'{"id_token":"fake-private-token"' + suffix,
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 422
    assert response.json() == {"error": {
        "code": "validation_error", "message": "Periksa lagi data yang kamu kirim.",
    }}
    assert "fake-private-token" not in response.text + caplog.text
    verify.assert_not_called()
    assert db.query(User).count() == db.query(LoginSession).count() == 0
