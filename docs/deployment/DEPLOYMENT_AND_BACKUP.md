# Deployment, TLS/HTTPS & Backup/Restore Runbook

## 1. Environment Configuration
1. Copy `.env.example` to `.env` on the target host (never commit `.env`).
2. Generate strong cryptographic secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, 64-hex `ENCRYPTION_KEY`, `INTERNAL_SERVICE_TOKEN`).
3. Configure `TOOL_ALLOWED_DOMAINS` and `TOOL_REQUIRE_HTTPS=true`.

## 2. Container Deployment (Docker Compose)
```bash
docker compose up --build -d
docker compose exec backend npx prisma migrate deploy
docker compose exec backend npx tsx prisma/seed.ts
```

## 3. HTTPS & Reverse Proxy (Production TLS Termination)
Nginx listens on `:80` in local Compose and terminates TLS `:443` in staging/production using Let's Encrypt certificates (`/etc/letsencrypt/live/<domain>/fullchain.pem`), redirecting HTTP -> HTTPS and keeping PostgreSQL (`5432`) and Redis (`6379`) on private Docker networks only (never exposed publicly).

## 4. Backup & Restore Procedure
Use [backup-restore.sh](file:///c:/Users/chinn/Downloads/Agentsphere/infrastructure/scripts/backup-restore.sh) to take verified compressed `pg_dump` backups and test restores into an isolated recovery database.
