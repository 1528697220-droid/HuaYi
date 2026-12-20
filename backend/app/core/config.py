from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "Suifeng Short Drama AI Canvas"
    database_url: str = "sqlite:///./data/app.db"
    jwt_secret_key: str = Field(default="change-this-secret-before-production")
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60 * 24 * 7
    default_trial_seconds: int = 30 * 60
    usage_time_limit_enabled: bool = False
    usage_heartbeat_grace_seconds: int = 90
    xxgkami_base_url: str = "http://139.155.155.196/api"
    xxgkami_api_key: str = ""
    xxgkami_redeem_seconds: int = 30 * 24 * 60 * 60
    xxgkami_timeout_seconds: int = 15
    redis_url: str = "redis://127.0.0.1:6379/0"
    celery_broker_url: str = "redis://127.0.0.1:6379/1"
    celery_result_backend: str = "redis://127.0.0.1:6379/2"
    cors_origins: list[str] = [
        "http://127.0.0.1:1420",
        "http://localhost:1420",
        "http://127.0.0.1:5173",
        "http://localhost:5173",
        "tauri://localhost",
        "http://tauri.localhost",
        "https://tauri.localhost",
    ]

    @property
    def data_dir(self) -> Path:
        if self.database_url.startswith("sqlite:///./"):
            return Path(self.database_url.removeprefix("sqlite:///./")).parent
        return Path("data")

    @property
    def media_dir(self) -> Path:
        return self.data_dir / "media"

    @property
    def updates_dir(self) -> Path:
        return self.data_dir / "updates"


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    settings.media_dir.mkdir(parents=True, exist_ok=True)
    settings.updates_dir.mkdir(parents=True, exist_ok=True)
    return settings


settings = get_settings()
