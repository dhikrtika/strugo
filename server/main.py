import json
import logging
from collections import OrderedDict, deque
from datetime import date
from ipaddress import IPv6Address, ip_address
from math import ceil
from threading import Lock
from time import monotonic
from typing import Annotated
from urllib.parse import unquote
from uuid import UUID

from fastapi import Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import AfterValidator, BaseModel, Field, StringConstraints, TypeAdapter, ValidationError
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.exc import ObjectDeletedError, StaleDataError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.middleware.body_limit import RequestBodyLimitMiddleware
from starlette.routing import get_route_path

from auth import (
    check_session,
    create_session,
    get_current_user,
    get_or_create_user,
    get_session_hash,
    verify_google_token,
)
from config import settings
from database import db_session
from expenses import (
    BudgetRequest,
    ExpenseChanges,
    ExpenseRequest,
    ReadRequest,
    ReceiptRequest,
    list_expenses,
    lock_expenses,
    monthly_summary,
    preview_receipt,
    save_budget,
    save_manual,
    save_receipt,
    update_expense,
)
from feedback import FeedbackRequest, save_feedback
from models import Budget, Expense, LoginSession, User

app = FastAPI(title="Strugo", openapi_url="/openapi.json" if settings.api_docs else None)
logger = logging.getLogger(__name__)

ERRORS = {
    "google_login_failed": (401, "Login Google gagal. Coba lagi."),
    "invalid_session": (401, "Sesi tidak valid atau sudah berakhir. Silakan login lagi."),
    "not_found": (404, "Halaman tidak ditemukan."),
    "method_not_allowed": (405, "Cara akses ini tidak diizinkan."),
    "validation_error": (422, "Periksa lagi data yang kamu kirim."),
    "too_many_requests": (429, "Terlalu banyak permintaan. Coba lagi sebentar lagi, ya."),
    "server_error": (500, "Ada masalah di server. Coba lagi nanti."),
}
MONTH_ERROR = "Gunakan bulan yang valid dalam format YYYY-MM."


def check_year(month: str):
    if month.startswith("0000"):
        raise ValueError(MONTH_ERROR)
    return month


Month = Annotated[
    str, StringConstraints(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$"), AfterValidator(check_year),
]


def error_response(code, *, fields=None, headers=None, message=None):
    status, default_message = ERRORS[code]
    error = {"code": code, "message": message or default_message}
    if fields:
        error["fields"] = fields
    return JSONResponse({"error": error}, status_code=status, headers=headers)


def expense_not_found():
    return error_response("not_found", message="Catatan tidak ditemukan.")


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    fields = {}
    for problem in exc.errors():
        if problem["loc"] == ("path", "id"):
            return expense_not_found()
        if problem["loc"] in (("query", "month"), ("path", "month")):
            fields["month"] = MONTH_ERROR
        if problem["loc"] == ("body", "id_token"):
            fields["id_token"] = "Token Google harus berisi 1 sampai 10000 karakter."
    return error_response("validation_error", fields=fields)


@app.exception_handler(HTTPException)
async def http_error(request: Request, exc: HTTPException):
    if exc.status_code == 404 and exc.detail == "expense_not_found":
        return expense_not_found()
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


def rate_limit_key(ip: str | None) -> str | None:
    if not ip:
        return None
    try:
        address = ip_address(ip)
    except ValueError:
        return ip
    if isinstance(address, IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return f"{IPv6Address(int(address) >> 64 << 64)}/64"
    return str(address)


class ReadLimit:
    def __init__(self, clock=monotonic, max_clients=10000, per_minute=60):
        self.clock = clock
        self.per_minute = per_minute
        self.max_clients = max_clients
        self.clients = OrderedDict()
        self.lock = Lock()

    def retry_after(self, ip):
        key = rate_limit_key(ip)
        with self.lock:
            now = self.clock()
            # Ordered by last accepted request. Never evict a live client to make room.
            while self.clients:
                oldest = next(iter(self.clients.values()))[-1]
                if oldest > now - 60:
                    if key not in self.clients and len(self.clients) >= self.max_clients:
                        return max(1, ceil(oldest + 60 - now))
                    break
                self.clients.popitem(last=False)

            times = self.clients.setdefault(key, deque())
            while times and times[0] <= now - 60:
                times.popleft()
            if len(times) >= self.per_minute:
                return max(1, ceil(times[0] + 60 - now))
            times.append(now)
            self.clients.move_to_end(key)
            return 0


READ_PATH = "/v1/receipts/read"
read_limit = ReadLimit()
FEEDBACK_PATH = "/v1/feedback"
feedback_limit = ReadLimit(per_minute=10)
ACCOUNT_PATH = "/v1/account"


def exclude_private_access(record):
    # Uvicorn includes the client address in its access log.
    args = record.args
    if isinstance(args, tuple) and len(args) == 5 and isinstance(args[2], str):
        path = unquote(args[2].partition("?")[0]).rstrip("/")
        return not path.endswith((FEEDBACK_PATH, ACCOUNT_PATH))
    return True


logging.getLogger("uvicorn.access").addFilter(exclude_private_access)


@app.middleware("http")
async def handle_server_error(request: Request, call_next):
    try:
        limits = {READ_PATH: read_limit, FEEDBACK_PATH: feedback_limit}
        limit = limits.get(get_route_path(request.scope))
        if request.method == "POST" and limit:
            wait = limit.retry_after(request.client.host if request.client else None)
            if wait:
                return error_response("too_many_requests", headers={"Retry-After": str(wait)})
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


async def check_login_json(request: Request):
    checked_json(await request.body())


async def google_subject(body: GoogleLoginRequest) -> str:
    return await verify_google_token(body.id_token)


@app.post("/v1/auth/google", dependencies=[Depends(check_login_json)])
def login_with_google(
    response: Response, sub: str = Depends(google_subject), db: Session = db_session
):
    user = get_or_create_user(db, sub)
    response.headers["Cache-Control"] = "no-store"
    return create_session(db, user)


@app.delete("/v1/auth/session", status_code=204)
def logout(
    user: User = Depends(get_current_user),
    token_hash: str = Depends(get_session_hash),
    db: Session = db_session,
):
    lock_expenses(db, user.id)
    db.execute(
        delete(LoginSession).where(
            LoginSession.user_id == user.id, LoginSession.token_hash == token_hash
        )
    )
    db.commit()


@app.delete(ACCOUNT_PATH, status_code=204)
def delete_account(user: User = Depends(get_current_user), db: Session = db_session):
    lock_expenses(db, user.id)
    for model in (LoginSession, Expense, Budget):
        db.execute(delete(model).where(model.user_id == user.id))
    db.execute(delete(User).where(User.id == user.id))
    db.commit()


read_body = TypeAdapter(ReadRequest)
feedback_body = TypeAdapter(FeedbackRequest)
receipt_body = TypeAdapter(ReceiptRequest)
expense_body = TypeAdapter(ExpenseRequest)
changes_body = TypeAdapter(ExpenseChanges)
budget_body = TypeAdapter(BudgetRequest)


def request_schema(adapter, **extra):
    schema = {**adapter.json_schema(), **extra}
    return {"requestBody": {
        "required": True,
        "content": {"application/json": {"schema": schema}},
    }}


def check_keys(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError


def reject_constant(value):
    raise ValueError


def checked_json(raw: bytes) -> bytes:
    # Check every object, even in ignored fields. Keep Pydantic's JSON parsing
    # for field types, Unicode and nesting limits.
    try:
        json.loads(
            raw.decode("utf-8"), object_pairs_hook=check_keys, parse_constant=reject_constant,
        )
    except (ValueError, RecursionError):
        raise HTTPException(422) from None
    return raw


def invalid_body(exc: ValidationError, **overrides):
    messages = {
        "request_id": "Gunakan UUID yang valid.",
        "text": "Isi teks struk dengan 1 sampai 10000 karakter.",
        "today": "Gunakan tanggal yang valid dalam format YYYY-MM-DD.",
        "allow_duplicate": "Pilih true atau false.",
        "amount": "Isi nominal dengan angka bulat dari 1 sampai 1000000000.",
        "merchant": "Isi nama toko dengan 1 sampai 100 karakter tanpa karakter NUL.",
        "spent_on": "Gunakan tanggal yang valid dalam format YYYY-MM-DD.",
        **overrides,
    }
    fields = {}
    for problem in exc.errors(include_input=False):
        if problem["loc"]:
            field = problem["loc"][0]
            fields[field] = messages[field]
    return error_response("validation_error", fields=fields)


@app.post(FEEDBACK_PATH, status_code=201, openapi_extra=request_schema(feedback_body))
async def submit_feedback(request: Request):
    try:
        body = feedback_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(
            exc,
            rating="Isi penilaian dengan angka bulat dari 1 sampai 5.",
            text="Isi masukan maksimal 500 karakter tanpa karakter NUL.",
        )
    return await run_in_threadpool(save_feedback, body)


@app.post(READ_PATH, openapi_extra=request_schema(read_body))
async def read_only(request: Request):
    try:
        body = read_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(exc)
    return await run_in_threadpool(preview_receipt, body)


@app.post("/v1/receipts", status_code=201, openapi_extra=request_schema(receipt_body))
async def submit_receipt(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    # Parse only after login. Keep the raw body out of FastAPI validation errors.
    try:
        body = receipt_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(exc)
    return await run_in_threadpool(save_receipt, db, user.id, body)


@app.post("/v1/expenses", status_code=201, openapi_extra=request_schema(expense_body))
async def submit_expense(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    try:
        body = expense_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(exc)
    return await run_in_threadpool(save_manual, db, user.id, body)


@app.get("/v1/expenses")
def get_expenses(
    month: Month,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    return list_expenses(db, user.id, date.fromisoformat(month + "-01"))


def get_expense(
    id: UUID,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    expense = db.scalar(
        select(Expense).where(Expense.user_id == user.id, Expense.id == id)
    )
    check_session(db, user.id)
    if expense is None:
        raise HTTPException(404, "expense_not_found")
    # As in get_current_user, do not hold a connection while waiting for a thread.
    db.close()
    return expense


@app.patch(
    "/v1/expenses/{id}",
    openapi_extra=request_schema(
        changes_body, anyOf=[{"required": [field]} for field in ExpenseChanges.__annotations__],
    ),
)
async def edit_expense(
    request: Request,
    expense: Expense = Depends(get_expense),
    db: Session = db_session,
):
    try:
        changes = changes_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(exc)
    if not changes:
        return error_response("validation_error")

    def save():
        user_id = expense.user_id
        try:
            return update_expense(db, expense, changes)
        except (StaleDataError, ObjectDeletedError):
            # Distinguish account deletion from deletion of just this expense.
            db.rollback()
            check_session(db, user_id)
            raise HTTPException(404, "expense_not_found") from None

    return await run_in_threadpool(save)


@app.delete("/v1/expenses/{id}", status_code=204)
def delete_expense(
    id: UUID,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    lock_expenses(db, user.id)
    result = db.execute(
        delete(Expense).where(Expense.user_id == user.id, Expense.id == id)
    )
    if result.rowcount == 0:
        raise HTTPException(404, "expense_not_found")
    db.commit()


@app.put("/v1/budgets/{month}", openapi_extra=request_schema(budget_body))
async def put_budget(
    month: Month,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    try:
        body = budget_body.validate_json(checked_json(await request.body()))
    except ValidationError as exc:
        return invalid_body(exc)
    return await run_in_threadpool(save_budget, db, user.id, month, body["amount"])


@app.get("/v1/summary")
def get_summary(
    month: Month,
    user: User = Depends(get_current_user),
    db: Session = db_session,
):
    return monthly_summary(db, user.id, month)
