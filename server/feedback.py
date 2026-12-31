import argparse
from datetime import UTC
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects import postgresql, sqlite

from database import SessionLocal
from models import Feedback


class FeedbackRequest(BaseModel):
    model_config = ConfigDict(hide_input_in_errors=True)

    request_id: UUID
    rating: int = Field(strict=True, ge=1, le=5)
    text: str | None = Field(default=None, max_length=500, pattern=r"^[^\x00]*$", repr=False)


def save_feedback(body: FeedbackRequest):
    with SessionLocal.begin() as db:
        dialect = sqlite if db.get_bind().dialect.name == "sqlite" else postgresql
        statement = dialect.insert(Feedback).values(
            request_id=body.request_id,
            rating=body.rating,
            text=body.text if body.text and body.text.strip() else None,
        )
        db.execute(statement.on_conflict_do_nothing(index_elements=[Feedback.request_id]))
    return {"request_id": body.request_id}


def main():
    parser = argparse.ArgumentParser(description="Baca masukan terbaru.")
    parser.add_argument("--limit", default="20", help="Jumlah masukan (bawaan 20).")
    args = parser.parse_args()
    try:
        limit = int(args.limit)
        if limit < 1:
            raise ValueError
    except ValueError:
        parser.error("Jumlah masukan harus berupa bilangan bulat positif.")

    newest = select(Feedback).order_by(Feedback.created_at.desc(), Feedback.request_id).limit(limit)
    with SessionLocal() as db:
        rows = db.scalars(newest).all()
    if not rows:
        print("Belum ada masukan.")
    for row in rows:
        # SQLite returns UTC timestamps without timezone information.
        received = row.created_at
        if received.tzinfo is None:
            received = received.replace(tzinfo=UTC)
        message = repr(row.text) if row.text is not None else "-"
        print(f"{received.astimezone(UTC).isoformat()} {row.rating}/5 {message}")


if __name__ == "__main__":
    main()
