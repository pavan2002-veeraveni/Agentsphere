from app.providers.registry import execute_with_retry_and_fallback
from app.schemas.evaluation import EvaluationCaseOutcome, EvaluationRunRequest, EvaluationRunResponse
from app.schemas.providers import ChatMessage, GenerateRequest


async def run_evaluation(request: EvaluationRunRequest) -> EvaluationRunResponse:
    outcomes: list[EvaluationCaseOutcome] = []
    passed = 0

    for case in request.cases:
        gen_req = GenerateRequest(
            organization_id=request.organization_id,
            provider_type=request.provider_type,
            model=request.model,
            messages=[
                ChatMessage(role="system", content="Evaluation runner"),
                ChatMessage(role="user", content=case.prompt),
            ],
        )
        gen_resp = await execute_with_retry_and_fallback(gen_req)
        lower_out = gen_resp.content.lower()
        matched = [kw for kw in case.expected_keywords if kw.lower() in lower_out]
        is_pass = len(matched) == len(case.expected_keywords)
        if is_pass:
            passed += 1
        outcomes.append(
            EvaluationCaseOutcome(
                case_id=case.case_id,
                passed=is_pass,
                output=gen_resp.content,
                matched_keywords=matched,
            )
        )

    total = len(request.cases)
    score = round(passed / total, 4) if total > 0 else 0.0
    return EvaluationRunResponse(
        organization_id=request.organization_id,
        score=score,
        passed_cases=passed,
        total_cases=total,
        details=outcomes,
    )
