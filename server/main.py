import logging

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import delete
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.middleware.body_limit import RequestBodyLimitMiddleware

from auth import (
    create_session,
    get_current_user,
    get_or_create_user,
    get_session_hash,
    verify_google_token,
)
from database import get_db
from expenses import ReceiptRequest, save_receipt
from models import LoginSession, User

app = FastAPI(title="Strugo")
logger = logging.getLogger(__name__)

ERRORS = {
    "google_login_failed": (401, "Login Google gagal. Coba lagi."),
    "invalid_session": (401, "Sesi tidak valid atau sudah berakhir. Silakan login lagi."),
    "not_found": (404, "Halaman tidak ditemukan."),
    "method_not_allowed": (405, "Cara akses ini tidak diizinkan."),
    "validation_error": (422, "Periksa lagi data yang kamu kirim."),
    "server_error": (500, "Ada masalah di server. Coba lagi nanti."),
}


def error_response(code, *, fields=None, headers=None):
    status, message = ERRORS[code]
    error = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    return JSONResponse({"error": error}, status_code=status, headers=headers)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    fields = {}
    for problem in exc.errors():
        if problem["loc"] == ("body", "id_token"):
            fields["id_token"] = "Token Google harus berisi 1 sampai 10000 karakter."
    return error_response("validation_error", fields=fields)


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    codes = {
        400: "validation_error",
        401: "invalid_session",
        404: "not_found",
        405: "method_not_allowed",
        422: "validation_error",
    }
    code = codes.get(exc.status_code, "server_error")
    if exc.status_code == 401 and exc.detail == "google_login_failed":
        code = "google_login_failed"
    return error_response(code, headers=exc.headers)


@app.middleware("http")
async def read_limited_body(request: Request, call_next):
    # Count streamed bytes even on routes that do not read a body.
    await request.body()
    return await call_next(request)


# Keep the limiter inside our error handler so its plain 413 becomes JSON.
app.add_middleware(RequestBodyLimitMiddleware, max_body_size=128 * 1024)


@app.middleware("http")
async def handle_server_error(request: Request, call_next):
    try:
        response = await call_next(request)
        if response.status_code == 413:
            return error_response("validation_error")
        return response
    except Exception:
        # Stop here so Uvicorn never logs an exception containing a token.
        logger.error("Permintaan gagal diproses.")
        return error_response("server_error")


class GoogleLoginRequest(BaseModel):
    id_token: str = Field(min_length=1, max_length=10000)


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/v1/auth/google")
def login_with_google(
    body: GoogleLoginRequest, response: Response, db: Session = Depends(get_db)
):
    sub = verify_google_token(body.id_token)
    user = get_or_create_user(db, sub)
    response.headers["Cache-Control"] = "no-store"
    return create_session(db, user)


@app.delete("/v1/auth/session", status_code=204)
def logout(
    user: User = Depends(get_current_user),
    token_hash: str = Depends(get_session_hash),
    db: Session = Depends(get_db),
):
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.token_hash == token_hash
        )
    )
    db.commit()


@app.post(
    "/v1/receipts",
    status_code=201,
    openapi_extra={"requestBody": {
        "required": True,
        "content": {"application/json": {"schema": ReceiptRequest.model_json_schema()}},
    }},
)
async def submit_receipt(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Parse only after login. Keep the raw body out of FastAPI validation errors.
    try:
        body = ReceiptRequest.model_validate_json(await request.body())
    except ValidationError as exc:
        messages = {
            "request_id": "Gunakan UUID yang valid.",
            "text": "Isi teks struk dengan 1 sampai 10000 karakter.",
            "today": "Gunakan tanggal yang valid dalam format YYYY-MM-DD.",
            "allow_duplicate": "Pilih true atau false.",
        }
        fields = {}
        for problem in exc.errors(include_input=False):
            if problem["loc"]:
                field = problem["loc"][0]
                fields[field] = messages[field]
        return error_response("validation_error", fields=fields)
    return await run_in_threadpool(save_receipt, db, user.id, body)
