from fastapi import Depends
from sqlalchemy import create_engine, event, make_url
from sqlalchemy.exc import DBAPIError, SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from config import settings

url = make_url(settings.database_url)
engine = create_engine(url, hide_parameters=True, pool_pre_ping=url.get_backend_name() == "postgresql")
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

elif engine.dialect.name == "postgresql":

    @event.listens_for(engine, "handle_error")
    def hide_error_values(context):
        # PostgreSQL can repeat parameters in DETAIL even with hide_parameters.
        # Keep SQLSTATE and constraint names for conflict handling.
        error = context.sqlalchemy_exception
        if context.connection is not None and isinstance(error, DBAPIError):
            error.orig.args = error.args = (type(error.orig).__name__,)
