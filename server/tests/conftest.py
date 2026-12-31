import gc
import os
import sqlite3
import tempfile
from contextlib import closing

test_folder = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = f"sqlite:///{test_folder.name}/test.db"
os.environ["GOOGLE_CLIENT_ID"] = "test-client-id"
os.environ["API_DOCS"] = "true"

import pytest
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


@pytest.fixture
def db():
    config = Config("alembic.ini")
    command.upgrade(config, "head")
    with SessionLocal() as session:
        yield session
    engine.dispose()
    command.downgrade(config, "base")


@pytest.fixture
def observer(db):
    # Keep the server's pool intact and take a read lock from outside it.
    with engine.connect() as connection:
        connection.exec_driver_sql("PRAGMA busy_timeout=50")
    with closing(sqlite3.connect(engine.url.database)) as reader:
        yield reader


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
