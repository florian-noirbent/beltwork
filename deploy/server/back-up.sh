#!/usr/bin/env bash
# Dumps the database into backups/ and keeps the last files (docs/deployment.md, "Backups"). deploy.sh
# and maintain.sh run it, in the directory of the stack.
set -euo pipefail
umask 077

readonly backups_kept=7

file=backups/beltwork-$(date -u +%Y%m%dT%H%M%SZ).dump
mkdir -p backups
trap 'rm -f "$file.partial"' EXIT
docker compose exec -T postgres pg_dump --username beltwork --format custom --no-privileges beltwork \
  </dev/null >"$file.partial"
# Fails on a dump that was cut short.
docker compose exec -T postgres pg_restore --list <"$file.partial" >/dev/null
mv "$file.partial" "$file"

# The names sort by date, the oldest first.
dumps=(backups/beltwork-*.dump)
surplus=$((${#dumps[@]} - backups_kept))
if ((surplus > 0)); then
  rm -- "${dumps[@]:0:surplus}"
fi
