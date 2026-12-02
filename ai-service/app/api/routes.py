import json
from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from app.core.security import verify_internal_token
from app.evaluation.evaluator import run_evaluation
from app.orchestration.prompt_builder import build_grounded_messages
from app.providers.registry import check_provider_health, execute_with_retry_and_fallback
from app.retrieval.retriever import query_tenant_knowledge
from app.schemas.evaluation import EvaluationRunRequest, EvaluationRunResponse
from app.schemas.ingestion import DocumentIngestRequest, DocumentIngestResponse
from app.schemas.providers import (
    ChatMessage,
    GenerateRequest,
    GenerateResponse,
    ProviderHealthCheckRequest,
    ProviderHealthCheckResponse,
)
from app.schemas.retrieval import RetrievalQueryRequest, RetrievalQueryResponse, RetrievedContextItem
from app.services.knowledge_service import ingest_and_index_document, remove_document_vectors

router = APIRouter(prefix="/api/v1", dependencies=[Depends(verify_internal_token)])


class PromptBuildRequest(BaseModel):
    system_instructions: str
    user_input: str
    retrieved_contexts: list[RetrievedContextItem] = []


class PromptBuildResponse(BaseModel):
    messages: list[ChatMessage]


@router.post("/ingest", response_model=DocumentIngestResponse)
async def ingest_document(payload: DocumentIngestRequest) -> DocumentIngestResponse:
    return await ingest_and_index_document(payload)


@router.delete("/documents/{document_id}")
async def delete_document_vectors(
    document_id: str,
    organization_id: str = Query(..., min_length=1),
) -> dict:
    deleted = remove_document_vectors(organization_id=organization_id, document_id=document_id)
    return {"organization_id": organization_id, "document_id": document_id, "deleted_chunks": deleted}


@router.post("/retrieve", response_model=RetrievalQueryResponse)
async def retrieve_knowledge(payload: RetrievalQueryRequest) -> RetrievalQueryResponse:
    return await query_tenant_knowledge(payload)


@router.post("/providers/generate", response_model=GenerateResponse)
async def generate_completion(payload: GenerateRequest) -> GenerateResponse:
    return await execute_with_retry_and_fallback(payload)


@router.post("/providers/stream")
async def stream_completion(payload: GenerateRequest) -> StreamingResponse:
    result = await execute_with_retry_and_fallback(payload)

    async def event_stream():
        words = result.content.split(" ")
        for idx, word in enumerate(words):
            chunk = word + (" " if idx < len(words) - 1 else "")
            yield f"data: {json.dumps({'delta': chunk})}\n\n"
        yield f"data: {json.dumps({'done': True, 'usage': result.usage.model_dump()})}\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/providers/health", response_model=ProviderHealthCheckResponse)
async def provider_health(payload: ProviderHealthCheckRequest) -> ProviderHealthCheckResponse:
    return await check_provider_health(
        provider_type=payload.provider_type,
        api_key=payload.api_key,
        base_url=payload.base_url,
    )


@router.post("/orchestrate/prompt", response_model=PromptBuildResponse)
async def construct_prompt(payload: PromptBuildRequest) -> PromptBuildResponse:
    return PromptBuildResponse(
        messages=build_grounded_messages(
            system_instructions=payload.system_instructions,
            user_input=payload.user_input,
            retrieved_contexts=payload.retrieved_contexts,
        )
    )


@router.post("/evaluations/run", response_model=EvaluationRunResponse)
async def evaluate_agent(payload: EvaluationRunRequest) -> EvaluationRunResponse:
    return await run_evaluation(payload)
