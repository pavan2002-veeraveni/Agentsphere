from abc import ABC, abstractmethod
from app.schemas.providers import GenerateRequest, GenerateResponse, ProviderHealthCheckResponse


class AIProviderAdapter(ABC):
    provider_name: str

    @abstractmethod
    async def generate(self, request: GenerateRequest) -> GenerateResponse:
        raise NotImplementedError

    @abstractmethod
    async def health_check(self, api_key: str | None = None, base_url: str | None = None) -> ProviderHealthCheckResponse:
        raise NotImplementedError
