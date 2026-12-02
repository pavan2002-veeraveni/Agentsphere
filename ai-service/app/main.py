from fastapi import FastAPI
from app.api.routes import router as v1_router
from app.core.config import get_settings

settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version="1.0.0",
    description="AgentSphere Python AI Service for Document Ingestion, Vector Retrieval, and Model Gateway",
)

app.include_router(v1_router)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok", "service": "ai-service", "default_provider": settings.ai_default_provider}
