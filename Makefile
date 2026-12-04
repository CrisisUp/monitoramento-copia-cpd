# ==============================================================================
# Makefile — monitoramento-cpd (Rack 01 CPD | Mosquitto mTLS + Zabbix 7.0)
#
# Ponto de entrada único da operação (ADR-006). No Windows: GNU Make
# (winget install ezwinports.make) rodado no Git Bash.
# Dependências Python: pip install -r requirements.txt
# ==============================================================================

# No Windows, as receitas precisam do bash do Git Bash. Fora dele (PowerShell,
# cmd), o make cai no cmd.exe sem avisar e as receitas fazem outra coisa.
ifeq ($(OS),Windows_NT)
ifndef MSYSTEM
$(error No Windows, rode o make pelo Git Bash (no PowerShell e no cmd as receitas não funcionam))
endif
# O Git Bash converte argumentos que parecem caminho (/mosquitto/certs/ca.crt
# vira C:/Program Files/Git/mosquitto/...) ao chamar docker.exe; aqui eles
# são caminhos dentro dos containers.
export MSYS_NO_PATHCONV := 1
export MSYS2_ARG_CONV_EXCL := *
endif
# Saída dos scripts Python em UTF-8 também no Windows (acentos e emojis).
export PYTHONUTF8 := 1

SHELL := /bin/bash
.SHELLFLAGS := -euo pipefail -c
.ONESHELL:
.DEFAULT_GOAL := help

# ------------------------------------------------------------------------------
# Configuração (tudo pode ser sobrescrito: make health GRAFANA_PORT=3001)
# ------------------------------------------------------------------------------
# Python do .venv (Linux/macOS ou Windows); senão python3; senão python.
PYTHON ?= $(firstword $(wildcard .venv/bin/python3 .venv/Scripts/python.exe) \
          $(shell python3 -c '' >/dev/null 2>&1 && echo python3 || echo python))
OPEN_CMD := $(if $(filter Windows_NT,$(OS)),cmd.exe /c start "",$(shell command -v open 2>/dev/null || command -v xdg-open 2>/dev/null || echo echo))
COMPOSE  := docker compose

MQTT_CONTAINER  ?= cpd-mosquitto
MQTT_SERVICE    ?= mosquitto
ZABBIX_SERVICE  ?= zabbix-server
MQTT_PORT       ?= 8883
MQTT_TOPIC_BASE ?= publico/rack_monitor_ABCD1234

ZABBIX_URL      ?= http://localhost:8080
GRAFANA_PORT    ?= $(or $(shell sed -n 's/^GRAFANA_PORT=\([0-9]*\).*/\1/p' .env 2>/dev/null),3000)
GRAFANA_URL     ?= http://localhost:$(GRAFANA_PORT)
NOC3D_URL       ?= $(GRAFANA_URL)/public/grafana-custom/noc/noc3d.html
DASHBOARD_URL   ?= $(GRAFANA_URL)/d/cpd-dashboard

BACKUP_DIR      ?= backups
TIMESTAMP       := $(shell date +%Y%m%d_%H%M%S)

# Exporta as variáveis do .env para o comando (os scripts Python as leem).
define LOAD_DOTENV
[ ! -f .env ] || { set -a; . ./.env; set +a; }
endef

# Cliente mTLS dentro do container do broker (identidade "client", ADR-011).
MQTT_TLS = -h localhost -p $(MQTT_PORT) --cafile /mosquitto/certs/ca.crt \
	--cert /mosquitto/certs/client.crt --key /mosquitto/certs/client.key

.PHONY: help check-env certs setup setup-triggers sync-triggers up down restart reset \
        ps logs logs-z health diagnostico zabbix-triggers-ok backup \
        test-rack test-e2e e2e-image ci report-last mqtt-restore mqtt-status \
        noc3d dashboard zabbix grafana shell shell-mqtt lint clean

# ------------------------------------------------------------------------------
# Ajuda auto-documentada
# ------------------------------------------------------------------------------
help: ## Lista os comandos por categoria
	@echo "========================================================================"
	echo " monitoramento-cpd — Comandos Disponíveis"
	echo "========================================================================"
	awk 'BEGIN {FS = ":.*##"} \
		/^##@/ { printf "\n %s:\n", substr($$0, 5) } \
		/^[a-zA-Z0-9_-]+:.*?##/ { printf "  make %-19s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	echo "========================================================================"

check-env: ## Valida Docker, Compose v2, Python com dependências e .env
	@command -v docker >/dev/null 2>&1 || { echo "❌ Docker não encontrado no PATH."; exit 1; }
	$(COMPOSE) version >/dev/null 2>&1 || { echo "❌ Docker Compose v2 não disponível."; exit 1; }
	command -v $(PYTHON) >/dev/null 2>&1 || { echo "❌ Python ($(PYTHON)) não encontrado."; exit 1; }
	$(PYTHON) -c 'import requests, dotenv' 2>/dev/null || { echo "❌ Faltam dependências Python: $(PYTHON) -m pip install -r requirements.txt"; exit 1; }
	[ -f .env ] || { cp .env.example .env && echo "⚠️  .env criado a partir do .env.example: troque as senhas antes de expor a stack."; }

##@ Ciclo de vida da stack
certs: ## Gera a PKI do mTLS em certs/ (idempotente; FORCAR=1 regenera)
	docker run --rm -v "$(CURDIR):/w" -w /w alpine:3.20 sh -c \
		'apk add -q --no-cache openssl >/dev/null && sh scripts/gerar_certs.sh $(if $(FORCAR),--forcar) certs'

setup: check-env certs ## Primeira vez: certs, sobe a stack, espera ficar saudável e provisiona o Zabbix
	$(COMPOSE) up -d --build --wait
	$(MAKE) --no-print-directory setup-triggers
	echo "✅ Setup concluído. Zabbix: $(ZABBIX_URL) | Grafana: $(GRAFANA_URL) | make health"

setup-triggers: check-env ## Provisiona host, itens, macros e triggers (configurar_zabbix.py, idempotente)
	@$(LOAD_DOTENV)
	$(PYTHON) configurar_zabbix.py

sync-triggers: setup-triggers ## Alias de setup-triggers

up: check-env ## Sobe todos os containers em background
	$(COMPOSE) up -d

down: ## Para a stack mantendo os dados (volumes)
	$(COMPOSE) down

restart: ## Reinicia todos os containers
	$(COMPOSE) restart

reset: ## APAGA todos os dados (volumes); pede confirmação (CONFIRMAR=SIM pula)
	@if [ "$(CONFIRMAR)" != "SIM" ]; then
	  echo "⚠️  Isto apaga os dados do Zabbix, do Grafana e do Mosquitto (o código fica)."
	  read -r -p "   Digite SIM para confirmar: " resposta
	  [ "$$resposta" = "SIM" ] || { echo "Abortado."; exit 1; }
	fi
	$(COMPOSE) down -v --remove-orphans
	echo "✅ Dados apagados. Para recomeçar: make setup"

##@ Diagnóstico e observabilidade
ps: ## Estado dos containers
	$(COMPOSE) ps

logs: ## Logs de todos os serviços em tempo real
	$(COMPOSE) logs -f --tail=100

logs-z: ## Logs do zabbix-server em tempo real
	$(COMPOSE) logs -f --tail=100 $(ZABBIX_SERVICE)

health: ## Broker mTLS, ponte, Zabbix, Grafana e NOC 3D (sai com erro se algo falhar)
	@{ \
		falhas=0; \
		ok() { echo "  ✅ $$1"; }; \
		falha() { echo "  ❌ $$1"; falhas=$$((falhas + 1)); }; \
		$(COMPOSE) ps --format 'table {{.Service}}	{{.Status}}'; \
		echo ""; \
		ponte=$$(docker exec $(MQTT_CONTAINER) mosquitto_sub $(MQTT_TLS) -C 1 -W 3 \
			-t '$$SYS/broker/connection/cpd-ponte-emqx/state' 2>/dev/null || true); \
		case "$$ponte" in \
			1) ok "Broker mTLS e ponte com broker.emqx.io conectada" ;; \
			0) falha "Ponte com broker.emqx.io desconectada (broker mTLS ok)" ;; \
			*) falha "Broker mTLS sem resposta (container $(MQTT_CONTAINER), certs/client.*)" ;; \
		esac; \
		curl -fsS "$(ZABBIX_URL)" >/dev/null && ok "Zabbix ($(ZABBIX_URL))" || falha "Zabbix ($(ZABBIX_URL))"; \
		curl -fsS "$(GRAFANA_URL)/api/health" >/dev/null && ok "Grafana ($(GRAFANA_URL))" || falha "Grafana ($(GRAFANA_URL))"; \
		curl -fsS "$(NOC3D_URL)" >/dev/null && ok "NOC 3D (página)" || falha "NOC 3D ($(NOC3D_URL))"; \
		[ "$$falhas" -eq 0 ] || { echo "❌ $$falhas verificação(ões) falharam"; exit 1; }; \
	}

diagnostico: ## Diagnóstico detalhado (CHECKS="zabbix mqtt" restringe; padrão: tudo)
	@$(LOAD_DOTENV)
	$(PYTHON) scripts/diagnostico_cpd.py $(CHECKS)

zabbix-triggers-ok: ## Confere via API se todas as triggers do rack estão em OK
	@$(LOAD_DOTENV)
	$(PYTHON) scripts/verificar_triggers_ok.py

backup: check-env ## Backup do PostgreSQL (Zabbix) e do banco do Grafana em backups/
	@mkdir -p "$(BACKUP_DIR)"
	$(LOAD_DOTENV)
	$(COMPOSE) exec -T postgres pg_dumpall -U "$${POSTGRES_USER:-zabbix}" | gzip > "$(BACKUP_DIR)/postgres_$(TIMESTAMP).sql.gz"
	echo "✅ $(BACKUP_DIR)/postgres_$(TIMESTAMP).sql.gz"
	$(COMPOSE) exec -T grafana tar -czf - -C /var/lib/grafana grafana.db > "$(BACKUP_DIR)/grafana_$(TIMESTAMP).tar.gz"
	echo "✅ $(BACKUP_DIR)/grafana_$(TIMESTAMP).tar.gz"

##@ Telemetria MQTT e testes ponta a ponta
test-rack: sync-triggers test-e2e ## Provisiona o Zabbix e roda a suíte E2E

test-e2e: check-env ## Suíte E2E via Docker (E2E_CENARIOS="porta,clima" restringe)
	@$(LOAD_DOTENV)
	export E2E_DOCKER_NETWORK MQTT_CONTAINER E2E_DOCKER_IMAGE
	bash scripts/run_e2e_docker.sh

e2e-image: ## Constrói a imagem Docker do runner E2E
	@$(LOAD_DOTENV)
	docker build -f Dockerfile.e2e -t "$${E2E_DOCKER_IMAGE:-monitoramento-cpd-e2e:latest}" .

ci: lint test-rack ## Pipeline completo: lint + provisionamento + suíte E2E

report-last: ## Mostra o último relatório E2E (reports/e2e_latest.json)
	@$(PYTHON) scripts/report_last.py

mqtt-restore: ## Republica status e ambiente normais do firmware (fixtures) como retidos
	docker exec -i $(MQTT_CONTAINER) mosquitto_pub $(MQTT_TLS) -r -s \
		-t "$(MQTT_TOPIC_BASE)/status" < tests/fixtures/firmware/status__normal.json
	docker exec -i $(MQTT_CONTAINER) mosquitto_pub $(MQTT_TLS) -r -s \
		-t "$(MQTT_TOPIC_BASE)/ambiente" < tests/fixtures/firmware/ambiente__normal.json
	echo "✅ Status e ambiente normais republicados em $(MQTT_TOPIC_BASE)/."

mqtt-status: ## Mostra as mensagens retidas do rack (status, ambiente, lwt)
	@docker exec $(MQTT_CONTAINER) mosquitto_sub $(MQTT_TLS) -v --retained-only -W 3 \
		-t "$(MQTT_TOPIC_BASE)/status" -t "$(MQTT_TOPIC_BASE)/ambiente" \
		-t "$(MQTT_TOPIC_BASE)/status/lwt" 2>&1 | grep -v '^Timed out$$' || true

##@ Acesso rápido
noc3d: ## Abre o NOC 3D (no Grafana; exige login)
	@$(OPEN_CMD) "$(NOC3D_URL)"

dashboard: ## Abre o dashboard 2D do CPD no Grafana
	@$(OPEN_CMD) "$(DASHBOARD_URL)"

zabbix: ## Abre o frontend do Zabbix
	@$(OPEN_CMD) "$(ZABBIX_URL)"

grafana: ## Abre o Grafana
	@$(OPEN_CMD) "$(GRAFANA_URL)"

shell: ## Shell no container do zabbix-server
	$(COMPOSE) exec $(ZABBIX_SERVICE) sh

shell-mqtt: ## Shell no container do broker
	$(COMPOSE) exec $(MQTT_SERVICE) sh

##@ Qualidade
lint: ## py_compile e ruff em configurar_zabbix.py, scripts/ e tests/
	@find configurar_zabbix.py scripts tests -type f -name '*.py' -print0 | xargs -0 $(PYTHON) -m py_compile
	if $(PYTHON) -m ruff --version >/dev/null 2>&1; then
	  $(PYTHON) -m ruff check configurar_zabbix.py scripts tests
	else
	  echo "ℹ️  ruff não instalado em $(PYTHON); pulando a análise estática."
	fi
	echo "✅ Lint Python ok."

clean: ## Remove caches Python
	@find . -path ./node_modules -prune -o -type d -name '__pycache__' -prune -exec rm -rf {} +
	find . -path ./node_modules -prune -o -type f \( -name '*.pyc' -o -name '*.pyo' \) -delete
	echo "✅ Caches removidos."
