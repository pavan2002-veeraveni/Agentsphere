#!/usr/bin/env bash
set -euo pipefail

echo "Bootstrapping AgentSphere..."
cd backend
npx prisma migrate deploy
npx tsx prisma/seed.ts
echo "Database migrated and seeded successfully."
