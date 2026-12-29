import re
import secrets
from datetime import timedelta
from functools import partial
from hashlib import sha256

from fastapi import HTTPException
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request
from google.oauth2 import id_token
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from config import settings
from models import LoginSession, User, utc_now


def verify_google_token(token: str) -> str:
    # Base64 decoders can silently skip invalid characters in the signature.
    if not re.fullmatch(r"[\w-]+\.[\w-]+\.[\w-]+", token, re.ASCII):
        raise HTTPException(401, "google_login_failed")

    try:
        claims = id_token.verify_oauth2_token(
            token, partial(Request(), timeout=5), audience=settings.google_client_id
        )
    except TransportError:
        raise HTTPException(500) from None
    except (GoogleAuthError, ValueError, KeyError, TypeError):
        raise HTTPException(401, "google_login_failed") from None

    if claims["exp"] <= utc_now().timestamp():
        raise HTTPException(401, "google_login_failed")
    sub = claims.get("sub")
    if not isinstance(sub, str) or not 1 <= len(sub) <= 255 or "\x00" in sub:
        raise HTTPException(401, "google_login_failed")
    return sub


def get_or_create_user(db: Session, sub: str) -> User:
    query = select(User).where(User.google_sub == sub)
    user = db.scalar(query)
    if user is None:
        user = User(google_sub=sub)
        db.add(user)
        try:
            db.flush()
        except IntegrityError:
            # Another login may have created this user at the same time.
            db.rollback()
            user = db.scalars(query).one()
    return user


def hash_token(token: str) -> str:
    return sha256(token.encode()).hexdigest()


def create_session(db: Session, user: User):
    token = secrets.token_urlsafe(32)
    expires_at = utc_now() + timedelta(days=30)
    db.add(
        LoginSession(user_id=user.id, token_hash=hash_token(token), expires_at=expires_at)
    )
    db.commit()
    return {"token": token, "expires_at": expires_at.isoformat().replace("+00:00", "Z")}
