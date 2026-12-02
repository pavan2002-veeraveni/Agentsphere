# Architecture & Service Data-Flow

## Service Topology

```mermaid
flowchart LR
    User["Browser / API Client"] -->|HTTPS / Port 80| Nginx["Nginx Reverse Proxy"]
    Nginx -->|"/"| Frontend["Next.js 15 Frontend (:3000)"]
    Nginx -->|"/api/*"| Backend["Express.js Core API (:4000)"]
    Backend -->|SQL + RLS| Postgres[("PostgreSQL 16 + pgvector")]
    Backend -->|Queues & Cache| Redis[("Redis 7 + BullMQ")]
    Worker["BullMQ Worker"] -->|Jobs| Redis
    Worker -->|State Persistence| Postgres
    Backend -->|"X-Internal-Token"| AIService["FastAPI AI Service (:8000)"]
    Worker -->|"X-Internal-Token"| AIService
    AIService -->|Configured API Key| ExternalLLM["OpenAI / Compatible LLM"]
    Backend -->|SSRF-Validated HTTPS| ExternalTools["Allowlisted External Tools"]
```

## Entity Ownership Boundaries

| Service | Authoritative Ownership |
|---|---|
| **PostgreSQL** | Authoritative system of record for all 42 business tables (`organizations`, `users`, `agents`, `prompts`, `tool_registry`, `documents`, `document_chunks`, `embeddings`, `workflows`, `executions`, `approval_requests`, `usage_records`, `subscriptions`, `audit_logs`, etc.). |
| **Express Backend** | Authentication, JWT/refresh rotation, RBAC, tenant context resolution, encrypted secrets, workflow/agent lifecycle, bounded execution state machine, approval gating, usage accounting, billing simulation. |
| **FastAPI AI Service** | Stateless/bounded document validation & extraction, chunking, embedding calculation, vector cosine scoring, prompt construction, and model gateway normalization. |
| **Redis / BullMQ** | Ephemeral job coordination and asynchronous execution/ingestion dispatch (`background_jobs` in PostgreSQL tracks durable job status). |
| **Next.js Frontend** | UI rendering, client-side Zod form validation, TanStack Query cache, and React Flow graph authoring. |
