#!/usr/bin/env bash
set -euo pipefail

E2E_NET="${E2E_DOCKER_NETWORK:-monitoramento-cpd_cpd-net}"
MQTT_CONTAINER_NAME="${MQTT_CONTAINER:-cpd-mosquitto}"
REPO_DIR="/c/Users/Admin/Desktop/monitoramento-cpd"

MSYS_NO_PATHCONV=1 docker run --rm --network "$E2E_NET" \
  -v "$REPO_DIR:/app" -w /app \
  --env-file .env \
  -e ZABBIX_URL="http://zabbix-web:8080/api_jsonrpc.php" \
  -e MQTT_CONTAINER="$MQTT_CONTAINER_NAME" \
  debian:bookworm-slim bash -c '
    apt-get update -qq &&
    DEBIAN_FRONTEND=noninteractive apt-get install -y -qq mosquitto-clients python3 python3-requests python3-dotenv >/dev/null &&
    python3 scripts/suite_testes_rack.py
  '
