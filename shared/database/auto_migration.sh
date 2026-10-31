#!/usr/bin/env bash
set -euo pipefail
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
set -a; . "$ROOT/.env"; set +a

MODE="${MODE:-deploy}"   # deploy | dev | push
CFG=prisma/prisma.config.ts
SERVICES=(auth)

for s in "${SERVICES[@]}"; do
  [ -d "prisma/schema/$s" ] || { echo "[!] skip $s"; continue; }
  echo "[+] $s ($MODE)"
  export SERVICE="$s"
  case "$MODE" in
    deploy) npx --no-install prisma migrate deploy --config "$CFG" ;;
    dev)    npx --no-install prisma migrate dev --config "$CFG" --name "${NAME:-init}" ;;
    push)   npx --no-install prisma db push --config "$CFG" ;;
  esac
  npx --no-install prisma generate --config "$CFG"
done