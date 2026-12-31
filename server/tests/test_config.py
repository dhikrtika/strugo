import traceback

import pytest
from pydantic import ValidationError

from config import Settings


@pytest.mark.parametrize(
    "address",
    [
        "MARK-invalid",
        "postgresql+psycopg://strugo:MARKa@MARKb@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@b:MARKc@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@MARKb/c@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@MARKb?c@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@MARKb:1/c@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@[MARKb]@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@[MARKb]/c@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@MARKb,c/d@127.0.0.1:5432/strugo",
        "postgresql+psycopg://strugo:MARKa@?MARKb=c@127.0.0.1:5432/strugo",
    ],
)
def test_invalid_database_url_hides_credentials(address):
    with pytest.raises(ValidationError, match="percent-encoded.*%40") as error:
        Settings(database_url=address, _env_file=None)
    output = "".join(traceback.format_exception(error.value))
    assert "MARK" not in output
    assert "input_value" not in output


@pytest.mark.parametrize(
    "address",
    [
        "sqlite:////tmp/strugo@test.db",
        "sqlite:///db@home@local.db",
        "sqlite:///strugo.db",
        "sqlite:///:memory:",
        "sqlite://",
        "postgresql+psycopg://strugo:a%40b%3Ac@localhost/strugo",
        "postgresql+psycopg://strugo@localhost/strugo",
        "postgresql+psycopg:///strugo?host=/tmp/pg@local",
        "postgresql+psycopg://[::1]:5432/strugo",
        "postgresql+psycopg:///strugo?host=one:5432&host=two:5433",
        "postgresql+psycopg://localhost/db@home?application_name=a%40b&sslmode=require",
    ],
)
def test_database_url_is_preserved(address):
    assert Settings(database_url=address, _env_file=None).database_url == address
