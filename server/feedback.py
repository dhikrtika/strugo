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


class FeedbackParser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(
            2, "Gunakan uv run python -m feedback [--limit JUMLAH]. "
            "JUMLAH harus bilangan bulat 1 sampai 1000.\n",
        )


def main():
    parser = FeedbackParser(description="Baca masukan terbaru.", allow_abbrev=False)
    parser.add_argument(
        "--limit", type=int, default=20, choices=range(1, 1001), metavar="JUMLAH",
        help="Jumlah masukan dari 1 sampai 1000 (bawaan 20).",
    )
    limit = parser.parse_args().limit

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
