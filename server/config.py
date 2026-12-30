from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", hide_input_in_errors=True)

    database_url: str
    google_client_id: str
    api_docs: bool = False

    @field_validator("google_client_id")
    @classmethod
    def validate_google_client_id(cls, value: str) -> str:
        if not value or any(char.isspace() for char in value):
            raise ValueError("GOOGLE_CLIENT_ID wajib diisi tanpa spasi atau baris baru.")
        return value


settings = Settings()
