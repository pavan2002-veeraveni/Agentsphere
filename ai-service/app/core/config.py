from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_name: str = "AgentSphere AI Service"
    ai_service_port: int = 8000
    internal_service_token: str = "dev-internal-service-token"
    ai_default_provider: str = "mock"
    ai_embedding_dimension: int = 384
    ai_max_upload_bytes: int = 10 * 1024 * 1024  # 10 MB
    database_url: str = ""
    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    anthropic_api_key: str = ""
    gemini_api_key: str = ""


@lru_cache
def get_settings() -> Settings:
    return Settings()
