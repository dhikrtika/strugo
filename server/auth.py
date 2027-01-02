import re
import secrets
from datetime import timedelta
from hashlib import sha256
from json import JSONDecodeError

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth import jwt
from google.auth.exceptions import GoogleAuthError, TransportError
from google.oauth2 import id_token
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from config import settings
from database import db_session
from google_certs import GoogleCertificates
from models import LoginSession, User, utc_now

certificates = GoogleCertificates()


async def verify_google_token(token: str) -> str:
    # Base64 decoders can silently skip invalid characters in the signature.
    if not re.fullmatch(r"[\w-]+\.[\w-]+\.[\w-]+", token, re.ASCII):
        raise HTTPException(401, "google_login_failed")

    try:
        key_id = jwt.decode_header(token).get("kid")
        response = await certificates.get(
            id_token._GOOGLE_OAUTH2_CERTS_URL, "GET", key_id=key_id
        )
        claims = await run_in_threadpool(
            id_token.verify_oauth2_token,
            token,
            lambda url, method: response,
            audience=settings.google_client_id,
            clock_skew_in_seconds=10,
        )
    # google-auth wraps malformed tokens but lets certificate decoding errors through.
    except (TransportError, JSONDecodeError, UnicodeDecodeError):
        raise HTTPException(500) from None
    except (GoogleAuthError, ValueError, KeyError, TypeError):
        raise HTTPException(401, "google_login_failed") from None

    # Google's clock tolerance also covers exp. Only allow it for iat.
    if claims["exp"] <= utc_now().timestamp():
        raise HTTPException(401, "google_login_failed")
    sub = claims.get("sub")
    if not isinstance(sub, str) or not 1 <= len(sub) <= 255 or "\x00" in sub:
        raise HTTPException(401, "google_login_failed")
    return sub


def get_or_create_user(db: Session, sub: str, *, lock=False) -> User:
    query = select(User).where(User.google_sub == sub)
    if lock:
        query = query.with_for_update()
    # A competing login may create the row and then lose it to a deletion.
    while (user := db.scalar(query)) is None:
        insert = sqlite_insert if db.get_bind().dialect.name == "sqlite" else postgres_insert
        db.execute(insert(User).values(google_sub=sub).on_conflict_do_nothing(
            index_elements=[User.google_sub],
        ))
    return user


def hash_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def create_session(db: Session, user: User):
    # Resolve the subject again under the write lock. In PostgreSQL always
    # lock the user before touching sessions, just like account deletion.
    sqlite = db.get_bind().dialect.name == "sqlite"
    if not sqlite:
        user = get_or_create_user(db, user.google_sub, lock=True)
    token = secrets.token_urlsafe(32)
    now = utc_now()
    expired_ids = (
        select(LoginSession.id)
        .where(LoginSession.expires_at <= now)
        .order_by(LoginSession.expires_at)
        .limit(100)
        .with_for_update(skip_locked=True)
    )
    db.execute(
        delete(LoginSession)
        .where(LoginSession.id.in_(expired_ids))
        .execution_options(synchronize_session=False)
    )
    if sqlite:
        # The cleanup DELETE holds SQLite's write lock even if no rows expired.
        user = get_or_create_user(db, user.google_sub)
    expires_at = now + timedelta(days=30)
    db.add(
        LoginSession(user_id=user.id, token_hash=hash_token(token), expires_at=expires_at)
    )
    db.commit()
    return {"token": token, "expires_at": expires_at.isoformat().replace("+00:00", "Z")}


def get_session_hash(
    request: Request, credentials: HTTPAuthorizationCredentials = Depends(HTTPBearer())
) -> str:
    token = credentials.credentials
    if len(request.headers.getlist("authorization")) != 1 or len(token) > 256:
        raise HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
    return hash_token(token)


def get_current_user(
    token_hash: str = Depends(get_session_hash), db: Session = db_session
) -> User:
    # Compare in SQL so SQLite never returns a naive datetime for this check.
    user = db.scalar(
        select(User)
        .join(LoginSession)
        .where(
            LoginSession.token_hash == token_hash,
            LoginSession.expires_at > utc_now(),
        )
    )
    # Return the connection now. Requests waiting for a thread must not hold one.
    db.close()
    if user is None:
        raise HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
    # The request-scoped Session keeps its info when close() returns the connection.
    db.info["token_hash"] = token_hash
    return user


def check_session(db: Session, user_id: int):
    # SQLite may already have reassigned this id, even to the same Google subject.
    active = db.scalar(select(LoginSession.user_id).where(
        LoginSession.token_hash == db.info["token_hash"],
        LoginSession.expires_at > utc_now(),
    ))
    if active != user_id:
        raise HTTPException(401, headers={"WWW-Authenticate": "Bearer"})
