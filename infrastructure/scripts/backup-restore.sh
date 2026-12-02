#!/usr/bin/env bash
set -euo pipefail

ACTION="${1:-backup}"
BACKUP_FILE="${2:-agentsphere_$(date +%Y%m%d_%H%M%S).sql.gz}"

if [ "$ACTION" = "backup" ]; then
  echo "Creating PostgreSQL backup -> $BACKUP_FILE"
  docker compose exec -T postgres pg_dump -U "${POSTGRES_USER:-agentsphere}" "${POSTGRES_DB:-agentsphere}" | gzip > "$BACKUP_FILE"
  echo "Backup complete: $BACKUP_FILE"
elif [ "$ACTION" = "restore" ]; then
  echo "Restoring PostgreSQL from $BACKUP_FILE"
  gunzip -c "$BACKUP_FILE" | docker compose exec -T postgres psql -U "${POSTGRES_USER:-agentsphere}" "${POSTGRES_DB:-agentsphere}"
  echo "Restore complete."
else
  echo "Usage: $0 [backup|restore] [file.sql.gz]"
  exit 1
fi
