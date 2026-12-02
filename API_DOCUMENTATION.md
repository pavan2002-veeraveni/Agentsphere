# API_DOCUMENTATION.md — AgentSphere REST API v1

Base URL: `/api/v1` (Interactive OpenAPI/Swagger UI served at `/api/docs`, spec JSON at `/api/v1/openapi.json`).

## Standard Envelope

Success:
```json
{
  "success": true,
  "data": { ... },
  "meta": { "page": 1, "limit": 20, "total": 42 },
  "correlationId": "uuid"
}
```

Error:
```json
{
  "success": false,
  "data": null,
  "error": { "code": "FORBIDDEN", "message": "Missing required permission" },
  "correlationId": "uuid"
}
```

## Authentication Headers

- `Authorization: Bearer <accessToken>` (optionally paired with `X-Organization-Id: <orgUuid>` for multi-org switching; validated against authenticated memberships).
- `X-Api-Key: <as_live_...>` (scoped API keys restricted to granted permissions and owning organization).

## Endpoint Groups

1. `/api/v1/auth` — `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /forgot-password`, `POST /reset-password`, `GET /me`
2. `/api/v1/organizations` — `GET /`, `POST /`, `GET /current`, `PATCH /current`, `GET /api-keys`, `POST /api-keys`, `DELETE /api-keys/:id`
3. `/api/v1/members` — `GET /`, `GET /roles`, `POST /invitations`, `POST /invitations/accept`, `PATCH /:memberId/role`, `DELETE /:memberId`
4. `/api/v1/agents` — `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `POST /:id/publish`, `POST /:id/deactivate`, `DELETE /:id`
5. `/api/v1/prompts` — `GET /`, `POST /`, `POST /:id/versions`, `POST /:id/versions/:versionId/publish`, `POST /:id/rollback`
6. `/api/v1/tools` — `GET /`, `POST /`, `PATCH /:id`, `POST /:id/credentials`, `POST /:id/permissions`, `POST /:id/test`, `DELETE /:id`
7. `/api/v1/knowledge` — `GET /sources`, `POST /sources`, `GET /documents`, `POST /documents`, `POST /documents/:id/reindex`, `POST /search`, `DELETE /documents/:id`
8. `/api/v1/workflows` — `GET /`, `POST /`, `PUT /:id/graph`, `POST /:id/publish`, `POST /:id/execute`
9. `/api/v1/executions` — `GET /`, `POST /` (supports `Idempotency-Key`), `GET /:id`, `POST /:id/cancel`, `POST /:id/retry`
10. `/api/v1/approvals` — `GET /`, `POST /:id/approve`, `POST /:id/reject`
11. `/api/v1/providers` — `GET /`, `POST /`, `POST /:id/health`, `DELETE /:id`
12. `/api/v1/usage` — `GET /summary`, `GET /records`
13. `/api/v1/billing` — `GET /plans`, `GET /subscription`, `POST /subscribe`, `PATCH /limits`
14. `/api/v1/audit` — `GET /`
15. `/api/v1/admin` — `GET /overview` (Platform Administrator only)
