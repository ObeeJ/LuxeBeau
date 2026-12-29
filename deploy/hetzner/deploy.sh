#!/usr/bin/env bash
# Deploy the latest main to the server. Run ON the server from /opt/luxebeau/deploy/hetzner,
# or remotely:  ssh root@SERVER 'cd /opt/luxebeau/deploy/hetzner && ./deploy.sh'
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "Missing .env (copy .env.example and fill it in)"; exit 1; }

PREV=$(git rev-parse HEAD)
git pull --ff-only
docker compose up -d --build

echo "Waiting for the API to become healthy..."
for i in $(seq 1 30); do
  if docker compose exec -T api wget -qO- http://127.0.0.1:8080/readyz >/dev/null 2>&1; then
    echo "API is ready at $(git rev-parse --short HEAD)"
    docker image prune -f >/dev/null
    exit 0
  fi
  sleep 3
done

echo "API did not become ready. Roll back with:  git checkout $PREV && docker compose up -d --build"
docker compose logs --tail=50 api
exit 1
