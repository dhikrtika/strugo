import os
import sqlite3
import tempfile
from contextlib import closing

test_folder = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = f"sqlite:///{test_folder.name}/test.db"
os.environ["GOOGLE_CLIENT_ID"] = "test-client-id"

import pytest
from alembic import command
from alembic.config import Config

from database import SessionLocal, engine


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
