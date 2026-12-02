from pydantic import BaseModel, Field


class EvaluationCase(BaseModel):
    case_id: str
    prompt: str
    expected_keywords: list[str] = Field(default_factory=list)


class EvaluationRunRequest(BaseModel):
    organization_id: str
    provider_type: str = "mock"
    model: str = "mock-gpt-4o-mini"
    cases: list[EvaluationCase] = Field(..., min_length=1)


class EvaluationCaseOutcome(BaseModel):
    case_id: str
    passed: bool
    output: str
    matched_keywords: list[str]


class EvaluationRunResponse(BaseModel):
    organization_id: str
    score: float
    passed_cases: int
    total_cases: int
    details: list[EvaluationCaseOutcome]
