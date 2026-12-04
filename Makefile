# ==============================================================================
# Makefile — monitoramento-cpd (Rack 01 CPD | Mosquitto mTLS + Zabbix 7.0)
# ==============================================================================

SHELL := /bin/bash
.SHELLFLAGS := -euo pipefail -c
.ONESHELL:
.DEFAULT_GOAL := help

# ------------------------------------------------------------------------------
# Configuração & Detecção de Ambiente
# ------------------------------------------------------------------------------
PYTHON          := $(if $(wildcard .venv/bin/python3),.venv/bin/python3,python3)
OPEN_CMD        := $(shell command -v open 2>/dev/null || command -v xdg-open 2>/dev/null || echo echo)
COMPOSE         := docker compose

MQTT_CONTAINER  ?= cpd-mosquitto
ZABBIX_CONTAINER?= zabbix-server
MQTT_HOST       ?= localhost
MQTT_PORT       ?= 8883
MQTT_TOPIC_BASE ?= publico/rack_monitor_ABCD1234

ZABBIX_URL      ?= http://localhost:8080
GRAFANA_PORT    ?= $(or $(shell sed -n 's/^GRAFANA_PORT=\([0-9]*\).*/\1/p' .env 2>/dev/null),3000)
GRAFANA_URL     ?= http://localhost:$(GRAFANA_PORT)
NOC3D_URL       ?= $(GRAFANA_URL)/public/grafana-custom/noc/noc3d.html
DASHBOARD_URL   ?= http://localhost:8088

BACKUP_DIR      ?= backups
TIMESTAMP       := $(shell date +%Y%m%d_%H%M%S)

# Carrega .env sem sobrescrever variáveis já exportadas pela CLI
define LOAD_DOTENV
[ ! -f .env ] || { set -a; . ./.env; set +a; }
endef

.PHONY: help check-env certs setup setup-triggers sync-triggers up down restart reset test-e2e e2e-image \
        ps logs logs-z health backup \
        test-rack ci report-last mqtt-restore mqtt-status \
        noc3d dashboard zabbix grafana shell shell-mqtt lint clean

# ------------------------------------------------------------------------------
# Ajuda Auto-Documentada
# ------------------------------------------------------------------------------
help: ## Exibe esta lista de comandos organizados por categoria
	@echo "========================================================================"
	@echo " monitoramento-cpd — Comandos Disponíveis"
	@echo "========================================================================"
	@awk 'BEGIN {FS = ":.*##"; printf ""} \
		/^##@/ { printf "\n %s:\n", substr($$0, 5) } \
		/^[a-zA-Z0-9_-]+:.*?##/ { printf "  make %-15s - %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo "========================================================================"

check-env: ## Valida presença de Docker, Python e arquivo .env
	@command -v docker >/dev/null 2>&1 || { echo "❌ Docker não encontrado no PATH."; exit 1; }
	@$(COMPOSE) version >/dev/null 2>&1 || { echo "❌ Docker Compose v2 não disponível."; exit 1; }
	@command -v $(PYTHON) >/dev/null 2>&1 || { echo "❌ Interpretador Python ($(PYTHON)) não encontrado."; exit 1; }
	@[ -f .env ] || { [ -f .env.example ] && cp .env.example .env && echo "⚠️  .env criado a partir de .env.example." || { echo "❌ .env ausente."; exit 1; }; }


##@ Ciclo de Vida da Stack
certs: ## Gera a PKI de desenvolvimento do mTLS em certs/ (idempotente; FORCAR=1 regenera)
	docker run --rm -v "$(CURDIR):/w" -w /w alpine:3.20 sh -c \
		'apk add -q --no-cache openssl >/dev/null && sh scripts/gerar_certs.sh $(if $(FORCAR),--forcar) certs'

setup: check-env certs ## Primeira vez: valida .env, gera certs, sobe stack e sincroniza triggers IaC
	$(COMPOSE) up -d --build
	$(MAKE) sync-triggers
	@echo "✅ Setup inicial concluído."

sync-triggers: setup-triggers ## Alias de setup-triggers

setup-triggers: check-env ## Provisiona host, itens MQTT, macros e triggers no Zabbix (configurar_zabbix.py, idempotente)
	$(LOAD_DOTENV)
	$(PYTHON) configurar_zabbix.py

up: check-env ## Sobe todos os containers em background
	$(COMPOSE) up -d

down: ## Para a stack mantendo os volumes persistentes
	$(COMPOSE) down

restart: check-env ## Reinicia todos os containers da stack
	$(COMPOSE) restart

reset: ## Apaga containers e volumes persistentes e recomeça do zero
	@echo "⚠️  Removendo todos os containers e volumes de dados..."
	$(COMPOSE) down -v --remove-orphans

##@ Diagnóstico & Observabilidade
ps: ## Mostra o estado atual dos containers
	$(COMPOSE) ps

logs: ## Acompanha logs em tempo real de todos os serviços
	$(COMPOSE) logs -f --tail=100

logs-z: ## Acompanha logs do zabbix-server
	$(COMPOSE) logs -f --tail=100 $(ZABBIX_CONTAINER)

health: ## Verifica saúde dos containers, broker mTLS e endpoints HTTP
	@echo ">>> Status dos Containers:"
	@$(COMPOSE) ps
	@echo ""
	@echo ">>> Verificação HTTP (Zabbix & Grafana):"
	@curl -fsS -o /dev/null "$(ZABBIX_URL)" && echo "  [OK] Zabbix Frontend ($(ZABBIX_URL))" || echo "  [FALHA] Zabbix Frontend ($(ZABBIX_URL))"
	@curl -fsS -o /dev/null "$(GRAFANA_URL)/api/health" && echo "  [OK] Grafana API ($(GRAFANA_URL))" || echo "  [FALHA] Grafana API ($(GRAFANA_URL))"

backup: check-env ## Gera backup comprimido dos volumes/bancos e dashboards
	@mkdir -p "$(BACKUP_DIR)"
	@$(LOAD_DOTENV); if $(COMPOSE) ps --services --filter "status=running" | grep -q "postgres"; then $(COMPOSE) exec -T postgres pg_dumpall -U "$${POSTGRES_USER:-zabbix}" | gzip > "$(BACKUP_DIR)/postgres_$(TIMESTAMP).sql.gz" && echo "✅ Backup PostgreSQL salvo em $(BACKUP_DIR)/postgres_$(TIMESTAMP).sql.gz"; else echo "⚠️  Container postgres não está em execução; pulando dump SQL."; fi


##@ Telemetria MQTT mTLS & Testes Ponta a Ponta
test-rack: sync-triggers test-e2e ## Provisiona o Zabbix e executa a suíte E2E (fixtures do firmware → mTLS → agent 2 → triggers)

ci: lint test-rack ## Pipeline completo: validação estática (lint) + sincronização IaC + suíte E2E

report-last: ## Exibe formatado no terminal o último relatório JSON em reports/e2e_latest.json
	@$(PYTHON) scripts/report_last.py

MQTT_TLS = -h localhost -p $(MQTT_PORT) --cafile /mosquitto/certs/ca.crt \
	--cert /mosquitto/certs/client.crt --key /mosquitto/certs/client.key

mqtt-restore: ## Republica status e ambiente normais do firmware (fixtures) nos tópicos retidos
	docker exec -i $(MQTT_CONTAINER) mosquitto_pub $(MQTT_TLS) -r -s \
		-t "$(MQTT_TOPIC_BASE)/status" < tests/fixtures/firmware/status__normal.json
	docker exec -i $(MQTT_CONTAINER) mosquitto_pub $(MQTT_TLS) -r -s \
		-t "$(MQTT_TOPIC_BASE)/ambiente" < tests/fixtures/firmware/ambiente__normal.json
	@echo "✅ Status e ambiente normais republicados em $(MQTT_TOPIC_BASE)/."

mqtt-status: ## Mostra as mensagens retidas do rack (status, ambiente, lwt) via mTLS
	docker exec $(MQTT_CONTAINER) mosquitto_sub $(MQTT_TLS) -v --retained-only -W 3 \
		-t "$(MQTT_TOPIC_BASE)/status" -t "$(MQTT_TOPIC_BASE)/ambiente" \
		-t "$(MQTT_TOPIC_BASE)/status/lwt" || true

##@ Acesso Rápido & Manutenção
noc3d: ## Abre o NOC 3D no navegador padrão
	@$(OPEN_CMD) "$(NOC3D_URL)"

dashboard: ## Abre o dashboard 2D no navegador padrão
	@$(OPEN_CMD) "$(DASHBOARD_URL)"

zabbix: ## Abre o frontend do Zabbix (porta 8080)
	@$(OPEN_CMD) "$(ZABBIX_URL)"

grafana: ## Abre o frontend do Grafana (porta GRAFANA_PORT, padrão 3000)
	@$(OPEN_CMD) "$(GRAFANA_URL)"

shell: ## Entra no shell interativo do container zabbix-server
	$(COMPOSE) exec $(ZABBIX_CONTAINER) sh

shell-mqtt: ## Entra no shell interativo do container cpd-mosquitto
	$(COMPOSE) exec $(MQTT_CONTAINER) sh

lint: ## Valida sintaxe Python (py_compile) e qualidade estática (ruff) em scripts/ e tests/
	@find scripts tests -type f -name '*.py' -print0 | xargs -0 $(PYTHON) -m py_compile
	@if $(PYTHON) -m ruff --version >/dev/null 2>&1; then \
		$(PYTHON) -m ruff check scripts tests; \
	else \
		echo "ℹ️  ruff não instalado em $(PYTHON); pulando análise estática."; \
	fi
	@echo "✅ Sintaxe e lint Python validados em scripts/ e tests/."

clean: ## Remove caches Python (__pycache__, .pyc) e temporários
	@find . -type d -name '__pycache__' -prune -exec rm -rf {} +
	@find . -type f \( -name '*.pyc' -o -name '*.pyo' \) -delete
	@echo "✅ Caches e temporários removidos."

e2e-image: ## Constrói ou atualiza a imagem Docker leve do runner E2E
	$(LOAD_DOTENV)
	docker build -f Dockerfile.e2e -t "$${E2E_DOCKER_IMAGE:-monitoramento-cpd-e2e:latest}" .

test-e2e: check-env ## Executa a suíte E2E do rack via Docker com --env-file .env
	$(LOAD_DOTENV)
	export E2E_DOCKER_NETWORK MQTT_CONTAINER E2E_DOCKER_IMAGE
	bash scripts/run_e2e_docker.sh

export ZABBIX_URL ?= http://localhost:8080/api_jsonrpc.php
export ZABBIX_USER ?= Admin
export ZABBIX_PASS ?= zabbix
# Vazio = todas as triggers do host ZABBIX_HOST; ou uma lista de IDs.
export ZABBIX_TRIGGERS ?=

.PHONY: zabbix-triggers-ok

zabbix-triggers-ok: ## Verifica via API se todas as triggers do rack estão em OK
	@$(PYTHON) scripts/verificar_triggers_ok.py
