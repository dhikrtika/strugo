from datetime import UTC, date, timedelta
from uuid import UUID

from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from models import Expense
from receipt_reader import read_receipt


class ReceiptRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    request_id: UUID
    text: str = Field(min_length=1, max_length=10000, pattern=r"\S", repr=False)
    today: date
    allow_duplicate: StrictBool = False

    @field_validator("today", mode="before")
    @classmethod
    def validate_today(cls, value):
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError("Gunakan tanggal YYYY-MM-DD.")
        return value


def expense_data(expense: Expense):
    created_at = expense.created_at
    # SQLite drops the timezone from our UTC timestamps.
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=UTC)
    return {
        "id": str(expense.id),
        "amount": expense.amount,
        "merchant": expense.merchant,
        "spent_on": expense.spent_on.isoformat(),
        "source": expense.source,
        "created_at": created_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
    }


def request_id_conflict(error: IntegrityError):
    # PostgreSQL reports the constraint name, SQLite reports its columns.
    diagnostic = getattr(error.orig, "diag", None)
    if diagnostic is not None:
        return (
            getattr(error.orig, "sqlstate", None) == "23505"
            and getattr(diagnostic, "constraint_name", None) == "uq_expenses_user_request"
        )
    return str(error.orig) == "UNIQUE constraint failed: expenses.user_id, expenses.request_id"


def save_receipt(db: Session, user_id: int, body: ReceiptRequest):
    previous = select(Expense).where(
        Expense.user_id == user_id, Expense.request_id == body.request_id
    )
    saved = db.scalar(previous)
    if saved is not None:
        return expense_data(saved)

    receipt = read_receipt(body.text)
    if not receipt.is_clear or receipt.amount is None:
        return JSONResponse(
            {"error": {
                "code": "amount_not_found",
                "message": "Nominal tidak terbaca. Isi sendiri, ya.",
            }},
            status_code=422,
        )

    spent_on = receipt.spent_on or body.today
    if spent_on - body.today > timedelta(days=1):
        spent_on = body.today

    if not body.allow_duplicate:
        duplicate = db.scalar(
            select(Expense)
            .where(
                Expense.user_id == user_id,
                Expense.amount == receipt.amount,
                Expense.merchant == receipt.merchant,
                Expense.spent_on == spent_on,
            )
            .order_by(Expense.created_at.desc())
            .limit(1)
        )
        if duplicate is not None:
            # A concurrent retry may have finished while we read the receipt.
            saved = db.scalar(previous)
            if saved is not None:
                return expense_data(saved)
            return JSONResponse(
                {
                    "error": {
                        "code": "possible_duplicate",
                        "message": "Pengeluaran ini sepertinya sudah tercatat. Tetap simpan?",
                    },
                    "expense": expense_data(duplicate),
                },
                status_code=409,
            )

    expense = Expense(
        user_id=user_id,
        request_id=body.request_id,
        amount=receipt.amount,
        merchant=receipt.merchant,
        spent_on=spent_on,
        source="receipt",
    )
    db.add(expense)
    try:
        db.commit()
    except IntegrityError as error:
        if not request_id_conflict(error):
            raise
        db.rollback()
        expense = db.scalars(previous).one()
    return expense_data(expense)
