from fastapi import Depends
from sqlalchemy import create_engine, event
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from config import settings

engine = create_engine(settings.database_url, hide_parameters=True)
SessionLocal = sessionmaker(engine)


def get_db():
    with SessionLocal() as db:
        try:
            yield db
        except SQLAlchemyError:
            # SQLite can leave a transaction open after a failed COMMIT.
            db.invalidate()
            raise


# Return the connection before a slow client can block the response.
db_session = Depends(get_db, scope="function")


class Base(DeclarativeBase):
    pass


if engine.dialect.name == "sqlite":

    @event.listens_for(engine, "connect")
    def enable_foreign_keys(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
