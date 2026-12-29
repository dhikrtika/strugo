import os
import tempfile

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