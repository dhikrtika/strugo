import gc
import os
import sqlite3
import tempfile
from contextlib import closing, contextmanager
from uuid import uuid4

import pytest
from sqlalchemy import create_engine, event, make_url
from sqlalchemy.schema import CreateSchema, DropSchema

if test_url := os.getenv("TEST_POSTGRESQL_URL"):
    url = make_url(test_url)
    if url.drivername != "postgresql+psycopg":
        raise ValueError("Gunakan postgresql+psycopg untuk TEST_POSTGRESQL_URL.")
    schema = f"test_{uuid4().hex}"
    isolated = url.update_query_dict({"options": f"-csearch_path={schema}"})
    os.environ["DATABASE_URL"] = isolated.render_as_string(hide_password=False)
else:
    test_folder = tempfile.TemporaryDirectory()
    os.environ["DATABASE_URL"] = f"sqlite:///{test_folder.name}/test.db"
os.environ["GOOGLE_CLIENT_ID"] = "test-client-id"
os.environ["API_DOCS"] = "true"

from alembic import command
from alembic.config import Config
from sqlalchemy.orm import Session

from database import SessionLocal, engine
from models import Expense


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item):
    # Keep collection of earlier tests' garbage out of timed reads.
    enabled = gc.isenabled()
    gc.disable()
    try:
        return (yield)
    finally:
        if enabled:
            gc.enable()


@pytest.fixture(scope="session")
def test_schema():
    if not test_url:
        yield
        return

    admin = create_engine(url, hide_parameters=True)
    with admin.begin() as connection:
        connection.execute(CreateSchema(schema))
    try:
        yield
    finally:
        with admin.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        admin.dispose()


@pytest.fixture
def db(test_schema):
    config = Config("alembic.ini")
    command.upgrade(config, "head")
    with SessionLocal() as session:
        yield session
    engine.dispose()
    command.downgrade(config, "base")


@pytest.fixture
def observer(db):
    if engine.dialect.name == "postgresql":
        import psycopg

        dsn = engine.url.set(drivername="postgresql").render_as_string(hide_password=False)
        with psycopg.connect(dsn, autocommit=True) as reader:
            yield reader
        return
    # Keep the server's pool intact and take a read lock from outside it.
    with engine.connect() as connection:
        connection.exec_driver_sql("PRAGMA busy_timeout=50")
    with closing(sqlite3.connect(engine.url.database)) as reader:
        yield reader


@pytest.fixture
def failed_commit(observer):
    def abort(connection):
        # PostgreSQL readers do not block COMMIT. Abort the transaction at commit instead.
        connection.exec_driver_sql("SELECT 1 / 0")

    @contextmanager
    def block(table):
        if engine.dialect.name == "sqlite":
            with observer:
                observer.execute("BEGIN")
                observer.execute(f"SELECT count(*) FROM {table}").fetchone()
                yield
        else:
            event.listen(engine, "commit", abort)
            try:
                yield
            finally:
                event.remove(engine, "commit", abort)

    return block


@pytest.fixture
def miss_first_lookup(monkeypatch):
    # Simulate a stale first read of an already committed competing save.
    scalar = Session.scalar

    def miss_once(session, statement, *args, **kwargs):
        if statement.column_descriptions[0]["entity"] is Expense:
            monkeypatch.setattr(Session, "scalar", scalar)
            return None
        return scalar(session, statement, *args, **kwargs)

    def enable():
        monkeypatch.setattr(Session, "scalar", miss_once)

    return enable
