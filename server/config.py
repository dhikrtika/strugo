from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy import make_url
from sqlalchemy.exc import ArgumentError


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", hide_input_in_errors=True)

    database_url: str
    google_client_id: str
    api_docs: bool = False

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str) -> str:
        try:
            backend = make_url(value).get_backend_name()
        except (ArgumentError, ValueError):
            pass
        else:
            if backend != "postgresql" or value.count("@") <= 1:
                return value
        raise ValueError(
            "DATABASE_URL tidak valid. Karakter khusus dalam kata sandi harus "
            "ditulis dalam bentuk percent-encoded, misalnya @ menjadi %40."
        )

    @field_validator("google_client_id")
    @classmethod
    def validate_google_client_id(cls, value: str) -> str:
        if not value or any(char.isspace() for char in value):
            raise ValueError("GOOGLE_CLIENT_ID wajib diisi tanpa spasi atau baris baru.")
        return value


settings = Settings()
