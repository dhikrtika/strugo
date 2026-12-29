import uuid
from datetime import date

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.exc import IntegrityError

from models import Budget, Expense, User

def test_same_google_account_twice_is_rejected(db):
    db.add(User(google_sub="user-a"))
    db.commit()

    db.add(User(google_sub="user-a"))
    with pytest.raises(IntegrityError):
        db.commit()

def test_expense_without_real_user_is_rejected(db):
    db.add(
        Expense(
            user_id=999,
            request_id=uuid.uuid4(),
            amount=25000,
            spent_on= date(2025, 6, 16),
            source="receipt",
        )
    )
    with pytest.raises(IntegrityError):
        db.commit()


def create_user(db, google_sub):
    user = User(google_sub=google_sub)
    db.add(user)
    db.commit()
    return user.id


def make_expense(user_id, request_id, amount=25000):
    return Expense(
        user_id=user_id,
        request_id=request_id,
        amount=amount,
        spent_on=date(2026, 12, 28),
        source="manual",
    )


@pytest.mark.parametrize("amount", [0, 1_000_000_001])
def test_expense_amount_outside_limits_is_rejected(db, amount):
    user_id = create_user(db, "user-a")
    db.add(make_expense(user_id, uuid.uuid4(), amount))
    with pytest.raises(IntegrityError):
        db.commit()


@pytest.mark.parametrize("amount", [1, 1_000_000_000])
def test_expense_amount_at_limits_is_accepted(db, amount):
    user_id = create_user(db, "user-a")
    db.add(make_expense(user_id, uuid.uuid4(), amount))
    db.commit()

    assert db.query(Expense).one().amount == amount


def test_same_request_twice_is_rejected(db):
    user_id = create_user(db, "user-a")
    request_id = uuid.uuid4()
    db.add(make_expense(user_id, request_id))
    db.commit()

    db.add(make_expense(user_id, request_id))
    with pytest.raises(IntegrityError):
        db.commit()


def test_same_request_from_other_user_is_accepted(db):
    request_id = uuid.uuid4()
    db.add(make_expense(create_user(db, "user-a"), request_id))
    db.add(make_expense(create_user(db, "user-b"), request_id))
    db.commit()

    assert db.query(Expense).count() == 2


def test_second_budget_in_same_month_is_rejected(db):
    user_id = create_user(db, "user-a")
    db.add(Budget(user_id=user_id, month="2026-12", amount=1500000))
    db.add(Budget(user_id=user_id, month="2027-01", amount=1500000))
    db.commit()
    db.expunge_all()

    db.add(Budget(user_id=user_id, month="2026-12", amount=2000000))
    with pytest.raises(IntegrityError):
        db.commit()


def test_zero_budget_is_rejected(db):
    user_id = create_user(db, "user-a")
    db.add(Budget(user_id=user_id, month="2026-12", amount=0))
    with pytest.raises(IntegrityError):
        db.commit()


def test_migrations_match_models(db):
    command.check(Config("alembic.ini"))
