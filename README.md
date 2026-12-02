# AgentSphere — Multi-Tenant AI Agent, Knowledge & Workflow Automation SaaS Platform

AgentSphere is an enterprise multi-tenant SaaS platform that enables organizations to build, govern, execute, and monitor AI agents, versioned prompts, RAG knowledge bases, visual workflows, SSRF-hardened external tools, human-in-the-loop approvals, and token/cost quotas with strict tenant isolation.

## Architecture Overview

- **Frontend (`frontend/`)**: Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts, React Flow (`@xyflow/react`), Lucide Icons.
- **Core Backend (`backend/`)**: Express.js, TypeScript, Prisma ORM, PostgreSQL (with Row-Level Security & pgvector support), Redis + BullMQ, JWT + refresh token rotation, RBAC (`ORGANIZATION_OWNER`, `AI_BUILDER`, `WORKFLOW_OPERATOR`, `AUDITOR`, `PLATFORM_ADMIN`), Scoped API Keys, AES-256-GCM secret encryption, OpenAPI/Swagger.
- **Python AI Service (`ai-service/`)**: FastAPI, Pydantic, HTTPX, PyPDF, python-docx, Pytest. Handles document extraction/chunking, embeddings abstraction, tenant-isolated vector retrieval, AI provider gateway (real OpenAI-compatible + deterministic Mock), and evaluations.
- **Infrastructure (`infrastructure/`, `docker-compose.yml`)**: PostgreSQL (`pgvector/pgvector:pg16`), Redis 7, Nginx reverse proxy, Dockerfiles, and GitHub Actions CI.

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec backend npx prisma db seed
```

Services:
- **Nginx Gateway**: http://localhost
- **Frontend UI**: http://localhost:3000
- **Backend REST API**: http://localhost:4000/api/v1
- **Swagger / OpenAPI**: http://localhost:4000/api/docs
- **Python AI Service**: http://localhost:8000/docs

## Local Development & Verification

### 1. Python AI Service
```bash
cd ai-service
python -m venv .venv
# Windows: .venv\Scripts\pip install -r requirements.txt
# Linux/macOS: .venv/bin/pip install -r requirements.txt
.venv/Scripts/python -m pytest -v
```

### 2. Core Backend
```bash
cd backend
npm install
npx prisma generate
npm run typecheck
npm run build
npm test
```

### 3. Frontend
```bash
cd frontend
npm install
npm run typecheck
npm run build
```

## Seeded Demo Credentials

All seeded users use password `Password123!`:
- `owner@acme.ai` — Organization Owner + Platform Admin (**Acme AI Labs**)
- `builder@acme.ai` — AI Builder (**Acme AI Labs**)
- `operator@acme.ai` — Workflow Operator (**Acme AI Labs**)
- `auditor@acme.ai` — Auditor (**Acme AI Labs**)
- `owner@globex.io` — Organization Owner (**Globex Robotics** — isolated second tenant)
