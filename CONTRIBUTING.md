# CONTRIBUTING.md

## Development Standards

1. **Tenant Isolation First**: Every query and mutation on a tenant-owned entity MUST scope by `req.auth!.organizationId` derived from authenticated membership. Never trust client-supplied `organizationId`.
2. **Type Safety & Validation**: Validate all incoming payloads with Zod (`backend`) or Pydantic (`ai-service`).
3. **Secrets & Redaction**: Never log plaintext API keys, tool credentials, or JWTs. Store credentials encrypted with `encryptSecret()` (AES-256-GCM).
4. **Testing**: Run all three verification suites before opening a PR:
   - `cd backend && npm run typecheck && npm run build && npm test`
   - `cd ai-service && .venv/Scripts/python -m pytest -v`
   - `cd frontend && npm run typecheck && npm run build`
