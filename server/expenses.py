from calendar import monthrange
from dataclasses import replace
from datetime import UTC, date, timedelta
from typing import Annotated, TypedDict
from uuid import UUID

from fastapi.responses import JSONResponse
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StrictBool, StringConstraints
from sqlalchemy import and_, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from auth import check_session
from models import Budget, Expense, User
from receipt_reader import Receipt, read_receipt


def validate_date(value):
    if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
        raise ValueError("Gunakan tanggal YYYY-MM-DD.")
    return value


LocalDate = Annotated[date, BeforeValidator(validate_date)]
Amount = Annotated[int, Field(strict=True, ge=1, le=1000000000)]
Merchant = Annotated[str, StringConstraints(
    strip_whitespace=True, min_length=1, max_length=100, pattern=r"^[^\x00]*$",
)]


class BudgetRequest(TypedDict):
    amount: Amount


class ExpenseRequest(TypedDict):
    request_id: UUID
    amount: Amount
    merchant: Merchant | None
    spent_on: LocalDate


class ExpenseChanges(TypedDict, total=False):
    amount: Amount
    merchant: Merchant
    spent_on: LocalDate


class ReadRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    text: str = Field(min_length=1, max_length=10000, pattern=r"\S", repr=False)
    today: LocalDate


class ReceiptRequest(ReadRequest):
    request_id: UUID
    allow_duplicate: StrictBool = False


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


def lock_expenses(db: Session, user_id: int):
    if db.get_bind().dialect.name == "sqlite":
        # sqlite3's legacy mode does not start a transaction for the login SELECT.
        db.connection().exec_driver_sql("BEGIN IMMEDIATE")
    else:
        db.scalar(select(User.id).where(User.id == user_id).with_for_update())
    check_session(db, user_id)


def by_request_id(user_id: int, request_id: UUID):
    return select(Expense).where(
        Expense.user_id == user_id, Expense.request_id == request_id
    )


def insert_expense(db: Session, expense: Expense, previous):
    try:
        # Roll back only the insert on a conflict, keeping the lock until we read the winner.
        with db.begin_nested():
            db.add(expense)
    except IntegrityError as error:
        if not request_id_conflict(error):
            raise
        expense = db.scalars(previous).one()
    result = expense_data(expense)
    db.commit()
    return result


def save_manual(db: Session, user_id: int, body: ExpenseRequest):
    lock_expenses(db, user_id)
    previous = by_request_id(user_id, body["request_id"])
    saved = db.scalar(previous)
    if saved is not None:
        return expense_data(saved)
    expense = Expense(user_id=user_id, source="manual", **body)
    return insert_expense(db, expense, previous)


def expenses_in_month(user_id: int, first: date):
    last = first.replace(day=monthrange(first.year, first.month)[1])
    return and_(Expense.user_id == user_id, Expense.spent_on.between(first, last))


def list_expenses(db: Session, user_id: int, first: date):
    rows = db.scalars(
        select(Expense)
        .where(expenses_in_month(user_id, first))
        .order_by(Expense.spent_on.desc(), Expense.created_at.desc(), Expense.id.desc())
    )
    result = {"expenses": [expense_data(row) for row in rows]}
    check_session(db, user_id)
    # Do not hold a connection while a slow client reads a long list.
    db.close()
    return result


def save_budget(db: Session, user_id: int, month: str, amount: int):
    lock_expenses(db, user_id)
    db.merge(Budget(user_id=user_id, month=month, amount=amount))
    db.commit()
    return {"month": month, "amount": amount}


def monthly_summary(db: Session, user_id: int, month: str):
    first = date.fromisoformat(month + "-01")
    latest_budget = (
        select(Budget.amount)
        .where(Budget.user_id == user_id, Budget.month <= month)
        .order_by(Budget.month.desc())
        .limit(1)
        .scalar_subquery()
    )
    budget, total = db.execute(
        select(latest_budget, func.coalesce(func.sum(Expense.amount), 0))
        .where(expenses_in_month(user_id, first))
    ).one()
    check_session(db, user_id)
    return {
        "month": month, "budget": budget, "total": total,
        "remaining": budget - total if budget is not None else None,
    }


def update_expense(db: Session, user_id: int, expense_id: UUID, changes: ExpenseChanges):
    expense = db.scalar(
        update(Expense)
        .where(Expense.user_id == user_id, Expense.id == expense_id)
        .values(changes)
        .returning(Expense)
    )
    if expense is None:
        return None
    result = expense_data(expense)
    db.commit()
    return result


def receipt_for_today(receipt: Receipt, today: date):
    if receipt.spent_on and receipt.spent_on - today > timedelta(days=1):
        return replace(receipt, is_clear=False, spent_on=None)
    if receipt.is_clear and receipt.spent_on is None:
        return replace(receipt, spent_on=today)
    return receipt


def preview_receipt(body: ReadRequest):
    return receipt_for_today(read_receipt(body.text, for_review=True), body.today)


def save_receipt(db: Session, user_id: int, body: ReceiptRequest):
    lock_expenses(db, user_id)
    previous = by_request_id(user_id, body.request_id)
    saved = db.scalar(previous)
    if saved is not None:
        return expense_data(saved)

    receipt = receipt_for_today(read_receipt(body.text), body.today)
    if not receipt.is_clear or receipt.amount is None:
        return JSONResponse(
            {"error": {
                "code": "amount_not_found",
                "message": "Nominal tidak terbaca. Isi sendiri, ya.",
            }},
            status_code=422,
        )

    if not body.allow_duplicate:
        duplicate = db.scalar(
            select(Expense)
            .where(
                Expense.user_id == user_id,
                Expense.amount == receipt.amount,
                Expense.merchant == receipt.merchant,
                Expense.spent_on == receipt.spent_on,
            )
            .order_by(Expense.created_at.desc(), Expense.id.desc())
            .limit(1)
        )
        if duplicate is not None:
            # A saved request takes precedence over a possible duplicate.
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
        spent_on=receipt.spent_on,
        source="receipt",
    )
    return insert_expense(db, expense, previous)
