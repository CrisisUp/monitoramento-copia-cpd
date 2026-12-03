#!/usr/bin/env bash
set -euo pipefail

E2E_NET="${E2E_DOCKER_NETWORK:-monitoramento-cpd_cpd-net}"
MQTT_CONTAINER_NAME="${MQTT_CONTAINER:-cpd-mosquitto}"
E2E_IMAGE="${E2E_DOCKER_IMAGE:-monitoramento-cpd-e2e:latest}"
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! docker image inspect "$E2E_IMAGE" >/dev/null 2>&1; then
  docker build -f Dockerfile.e2e -t "$E2E_IMAGE" .
fi

MSYS_NO_PATHCONV=1 docker run --rm --network "$E2E_NET" \
  -v "$REPO_DIR:/app" -w /app \
  --env-file .env \
  -e ZABBIX_URL="http://zabbix-web:8080/api_jsonrpc.php" \
  -e MQTT_CONTAINER="$MQTT_CONTAINER_NAME" \
  "$E2E_IMAGE" python3 scripts/suite_testes_rack.py
