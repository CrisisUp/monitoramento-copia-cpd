# Monitoramento CPD - Zabbix 7.0 + Mosquitto mTLS + Observabilidade

[![Lint & Unit Tests](https://github.com/CrisisUp/monitoramento-cpd/actions/workflows/lint.yml/badge.svg?branch=main)](https://github.com/CrisisUp/monitoramento-cpd/actions/workflows/lint.yml)


> 📖 **História e Evolução Arquitetural:** Leia [docs/JORNADA.md](docs/JORNADA.md) para acompanhar a narrativa completa de como o projeto evoluiu de um único ESP32 na bancada até a observabilidade crítica com mTLS, IaC, CI/CD, Trigger Dependencies e SLA de 99.9%.
Stack de monitoramento, seguranca fisica e observabilidade para o CPD, integrada via ponte MQTT mTLS (:8883) a arquitetura distribuida do Elo5System2 (elo5-mosquitto nos topicos elo5/esp32-porta-01/status e elo5/esp32-rack-01/status).

## Arquitetura e Fluxo de Dados

- Nos ESP32 (esp32-porta-01 / esp32-rack-01) + ESP-NOW -> elo5-mosquitto (MQTT mTLS :8883)
- elo5-mosquitto -> cpd-mosquitto via Bridge mTLS (mosquitto/config/conf.d/bridge.conf) na rede elo5system2_elo5-net
- broker.emqx.io -> ponte -> cpd-mosquitto (mTLS) -> Zabbix agent 2 (`mqtt.get`, assinatura) -> Zabbix Server & Web 7.0 (itens dependentes JSONPath) — ver ADR-009
- Zabbix / Mosquitto -> Grafana + Prometheus + Exporters

## Comandos Principais

    cd ~/Desktop/monitoramento-cpd
    docker compose up -d mosquitto
    source .venv/bin/activate
    python configurar_zabbix.py
    python diag_zabbix.py
    pytest -v

### Testes unitários (Python + JS)

    python -m pip install -r requirements-dev.txt   # pytest, pytest-mock, ruff, ...
    pytest -v
    npm ci && npm test                              # vitest (config em vitest.config.js)

O CI (`.github/workflows/lint.yml`) roda os mesmos passos: `make lint`, `pytest` e `npm test`.

### Automação de Triggers e Testes E2E (`Makefile`)

- `make setup-triggers` — Executa `configurar_zabbix.py`, o único dono da configuração do Zabbix (ADR-009): host `esp32-rack-01`, itens `mqtt.get` do agent 2, macros e triggers. É idempotente e remove o que estiver fora do contrato.
- `make test-rack` — Executa `scripts/suite_testes_rack.py` testando ingestão MQTT via mTLS (`8883`) e transições `PROBLEM` / `OK` no Zabbix `7.0`.
- `make mqtt-restore` — Restaura o payload baseline (`23.4°C`, `FECHADA`, `NORMAL`, `dist_cm: 85.0`, `invasoes: 0`) com flag retained (`-r`) no tópico `elo5/esp32-rack-01/status`.
- `make mqtt-status` — Consulta a última mensagem retida no tópico do rack via mTLS (`8883`).
- `make ci` — Pipeline completo: validação estática (`make lint`), sincronização IaC (`make sync-triggers`) e suíte E2E (`make test-rack`).
- `make report-last` — Exibe formatado no terminal o último relatório JSON de auditoria E2E (`reports/e2e_latest.json`).

#### Relatórios de Auditoria E2E (`reports/`)

Ao final de cada execução de `make test-rack` ou `make ci` (tanto em `PASS` quanto em `FAIL`), `scripts/suite_testes_rack.py` grava localmente (ignorados pelo Git via `.gitignore`):

- `reports/e2e_YYYYMMDD_HHMMSS.json` — histórico datado com status, duração, timestamps UTC, `eventid`s (`PROBLEM` e `OK`) e tempo de recuperação.
- `reports/e2e_latest.json` — cópia sempre atualizada da última rodada (`schema_version: "1.0"`).

```json
{
  "schema_version": "1.0",
  "host": "esp32-rack-01",
  "status": "PASS",
  "started_at_utc": "2026-11-26T12:22:00.120411+00:00",
  "finished_at_utc": "2026-11-26T12:22:18.842190+00:00",
  "duration_seconds": 18.72,
  "error": null,
  "summary": { "total_triggers": 3, "passed": 3, "failed": 0 },
  "triggers": [
    {
      "triggerid": "25232",
      "name": "Temperatura Crítica no Rack",
      "problem_eventid": "4182",
      "problem_timestamp_utc": "2026-11-26T12:22:03.000000+00:00",
      "ok_eventid": "4183",
      "ok_timestamp_utc": "2026-11-26T12:22:08.000000+00:00",
      "recovery_seconds": 5
    }
  ]
}
```

### Triggers Monitoradas no Zabbix (`esp32-rack-01`)

Definidas em `TRIGGERS` no `configurar_zabbix.py` (fonte única; os IDs variam por instalação, por isso a suíte E2E as localiza pelo nome).

**Ajustar limiares:** defina no `.env` a variável da macro (`{$TEMP.CRITICO}` → `ZBX_TEMP_CRITICO=30`) e rode `make setup-triggers`. Não altere macros nem triggers pela interface do Zabbix: o `configurar_zabbix.py` é o dono delas e desfaz mudanças feitas por fora.

| Trigger | Severidade | Expressão (resumo) |
| :--- | :--- | :--- |
| Coletor MQTT (Zabbix agent 2) indisponível | Alta | `last(zabbix[host,active_agent,available])=2` (ADR-010) |
| Ponte com o broker público desconectada há mais de `{$PONTE.TEMPO}` (1m) | Média | `last(cpd.ponte_emqx)=0 and nodata(cpd.ponte_emqx,{$PONTE.TEMPO})=1` (ADR-010) |
| Dispositivo desconectado do broker (LWT offline) | Média | `find(esp32.lwt,,"like","offline")=1` |
| Sem heartbeat há `{$ESP32.SEM_DADOS}` (2m) | Média | `nodata(esp32.heartbeat,{$ESP32.SEM_DADOS})=1` |
| Sem leituras do /ambiente há `{$ESP32.SEM_DADOS}` | Média | `nodata(<mestre /ambiente>,{$ESP32.SEM_DADOS})=1` (ADR-010) |
| Invasão ou emergência no rack | Alta | `esp32.estado` = `INVASAO SALA` ou `EMERGENCIA RACK` |
| Porta do rack aberta há mais de `{$PORTA.TEMPO}` (1m) | Média | `last(esp32.porta)=1 and nodata(esp32.porta,{$PORTA.TEMPO})=1` |
| Temperatura crítica / em alerta | Alta / Aviso | `min(esp32.temp,1m)>{$TEMP.CRITICO}` (32) / `{$TEMP.ALERTA}` (28) |
| Umidade crítica / em alerta | Alta / Aviso | `min(esp32.umid,1m)>{$UMID.CRITICO}` (80) / `{$UMID.ALERTA}` (65) |
| Sensor DHT22 sem leitura válida | Aviso | `last(esp32.sensor_dht_ok)=0` |

### Hierarquia Causal (`Trigger Dependencies`) e Governança (`Services & SLA 99.9%`)

Além do provisionamento de hosts, itens e triggers, o `configurar_zabbix.py` modela a dependência causal entre eventos e a visão executiva de disponibilidade no Zabbix 7.0:

* **Supressão de Tempestade de Alertas:** a cadeia de dependências segue o caminho do dado (coletor → ponte → LWT → heartbeat): as triggers de segurança e clima dependem das de liveness, que dependem da ponte e do coletor, então a falta de telemetria aponta o elo quebrado (ADR-010), evitando alertas em cascata durante quedas de energia ou rede. Os avisos de temperatura e umidade também dependem das respectivas triggers críticas.
* **Árvore de Services e SLA Mensal (99.9%):** triggers são roteadas automaticamente por tags semânticas (`climatizacao`, `seguranca-fisica` e `conectividade`) para os subdomínios de **`CPD - Infraestrutura Crítica`**, com apuração contínua de SLA mensal (`America/Sao_Paulo`).

## Segurança do broker (ADR-011)

O broker local só aceita **mTLS na porta 8883** (no host: `MQTT_HOST_PORT`, padrão 8883). Não há acesso anônimo pela rede nem WebSocket; a 1883 escuta só dentro do container, para o healthcheck. A identidade é o CN do certificado (`make certs`), e as permissões estão em `mosquitto/config/acl-mtls.conf`:

| Identidade | Pode |
| :--- | :--- |
| `zabbix-client` (agent 2) | ler os tópicos do rack e o estado da ponte |
| `client` (operação, suíte E2E, `make mqtt-*`) | ler e publicar nos tópicos do rack |
| `exporter` (mosquitto-exporter) | ler `$SYS` |

Para inspecionar o broker com uma ferramenta externa, use `certs/ca.crt` com `certs/client.crt` e `certs/client.key` em `localhost:8883` (ou na `MQTT_HOST_PORT` definida no `.env`).

## NOC 3D (ADR-012)

`make noc3d` abre `<Grafana>/public/grafana-custom/noc/noc3d.html` (também embutido no dashboard "CPD 3D"). O painel lê o Zabbix pelo plugin do Grafana, com a sessão de quem está logado: nenhuma senha do Zabbix vai para a página. Ele mostra só o que o Zabbix sabe:

- **Badge** no canto: `Zabbix | 24.1°C | porta fechada` (dado real), `rack sem telemetria: <trigger>` (ESP32, ponte ou coletor fora), `Zabbix indisponível (N×): <motivo>` (inclui HTTP 401 sem login no Grafana) ou `SIMULADO (não é o rack real)`.
- **Alertas** da cena = problemas ativos do host (limiares do `.env`); dado ausente ou velho aparece como `--`, nunca com valor padrão.
- **Demonstração sem Zabbix:** `noc3d.html?mock=1`.

## Testes End-to-End (MQTT mTLS + Zabbix 7.0)

A suíte `scripts/suite_testes_rack.py` publica os **payloads reais do firmware** (`tests/fixtures/firmware/`) nos tópicos reais do broker local via mTLS e confere, cenário a cenário (`invasao`, `porta`, `clima`, `sensor`, `lwt`, `ambiente`, `heartbeat`), os itens e a transição `PROBLEM` -> `OK` das triggers, localizadas pelo nome a partir de `configurar_zabbix.py`. Enquanto roda, simula o `/ambiente` e o `/heartbeat` periódicos do firmware e, no fim, restaura as mensagens retidas anteriores. Relatório em `reports/e2e_latest.json`. **Injeta dados no host real: use em ambiente de teste.**

- **Gerar a PKI de desenvolvimento:** `make certs` cria `certs/` (CA, `server`, `zabbix-client` e `client`) num container, sem precisar de openssl local; é idempotente e `make certs FORCAR=1` regenera tudo. O `make setup` já chama esse alvo.
- **Certificados mTLS:** `MQTT_CA_FILE=/app/certs/ca.crt`, `MQTT_CERT_FILE=/app/certs/client.crt` e `MQTT_KEY_FILE=/app/certs/client.key` via `.env`.
- **Cenários:** `E2E_CENARIOS=invasao,porta` roda só os escolhidos (vazio = todos, ~10 min por causa das janelas reais das triggers).

### Execução via Docker (`make e2e-image` e `make test-e2e`)

A suíte utiliza a imagem leve definida em `Dockerfile.e2e` (`debian:bookworm-slim` com `mosquitto-clients`, `python3`, `python3-requests`, `python3-dotenv` e `ca-certificates`) e o runner `scripts/run_e2e_docker.sh` para evitar reinstalação de pacotes e problemas de aspas/.ONESHELL no UCRT64:

```bash

make e2e-image
make test-e2e
```

Variáveis opcionais (`.env` ou ambiente): `E2E_DOCKER_NETWORK` (padrão `monitoramento-cpd_cpd-net`), `MQTT_CONTAINER` (padrão `cpd-mosquitto`) e `E2E_DOCKER_IMAGE` (padrão `monitoramento-cpd-e2e:latest`).

### Auditoria de triggers Zabbix (`make zabbix-triggers-ok`)

Verifica via API JSON-RPC se todas as triggers do host `esp32-rack-01` estão em **OK** (`value=0`); `ZABBIX_TRIGGERS="id1 id2"` restringe a lista:

```bash
make zabbix-triggers-ok
```

Sem a porta `8080` exposta no host, rode dentro da rede Docker:

```bash
docker run --rm --network monitoramento-cpd_cpd-net -v "$PWD:/app" -w /app \
  -e ZABBIX_URL="http://cpd-zabbix-web:8080/api_jsonrpc.php" \
  monitoramento-cpd-e2e:latest python3 scripts/verificar_triggers_ok.py
```
