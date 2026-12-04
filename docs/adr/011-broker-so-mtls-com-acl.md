# ADR-011: Broker local só com mTLS e ACL por identidade

- **Status:** Aceito (por delegação do responsável, 2026-12-04)
- **Data:** 2026-12-04
- **Autores:** [a preencher]
- **Contexto do projeto:** correção pós-auditoria (etapa 3 de 6); substitui o
  trecho "broker local anônimo" do ADR-001

## Contexto

Desde o ADR-009, o Zabbix lê os tópicos do rack no broker local
(`publico/rack_monitor_ABCD1234/...`). O broker tinha três listeners:

| Porta | Acesso | Quem usava |
|---|---|---|
| 1883 | **anônimo**, publicada no host | healthcheck do compose; mosquitto-exporter |
| 9001 | **anônimo** (WebSocket), publicada no host | ninguém (o NOC 3D e o Grafana leem do Zabbix) |
| 8883 | mTLS | agent 2, suíte E2E, operação |

Qualquer máquina na rede local podia, pela 1883 ou pela 9001, **publicar
leituras falsas** (porta fechada, temperatura normal) que o Zabbix registraria
como do dispositivo, ou apagar as retidas. Na 8883, qualquer certificado
válido podia ler e publicar em qualquer tópico, inclusive a identidade do
Zabbix, que só precisa ler.

## Decisão

1. **Sem acesso anônimo pela rede.** A 1883 passa a escutar só em `127.0.0.1`
   dentro do container (para o healthcheck) e o anônimo só lê `$SYS/#`. Ela
   deixa de ser publicada no host.
2. **Sem WebSocket.** O listener 9001 é removido: não tem consumidor. Se um
   cliente de navegador for necessário, ele volta com autenticação e ACL só de
   leitura, num ADR próprio.
3. **ACL por identidade na 8883** (`per_listener_settings true`; usuário = CN do
   certificado; o que não está na ACL é negado):

   | Identidade | Permissão |
   |---|---|
   | `zabbix-client` (agent 2) | lê `publico/rack_monitor_ABCD1234/#` e `$SYS/broker/connection/#` |
   | `client` (operação, suíte E2E) | lê e publica `publico/rack_monitor_ABCD1234/#`; lê `$SYS/broker/connection/#` |
   | `exporter` (mosquitto-exporter) | lê `$SYS/#` |

4. **O exporter passa para a 8883** com certificado próprio (`make certs`
   emite `exporter`).

A ponte com o broker público é uma conexão de saída: não abre porta, e as
mensagens que ela traz não passam pela ACL dos clientes.

## Consequências

### Positivas
- Ninguém na rede consegue injetar dados nos tópicos que o Zabbix lê sem um
  certificado de identidade com permissão de escrita (`client`).
- O coletor do Zabbix não consegue publicar: um vazamento da chave dele não
  permite falsificar telemetria.
- Duas portas a menos expostas no host.

### Negativas
- Ferramentas de terceiros (ex.: MQTT Explorer) precisam do certificado
  `client` para inspecionar o broker.
- ~~Avisos do Mosquitto 2.0 sobre dono e permissão dos arquivos de ACL~~
  (resolvido): o bind mount vindo do Windows chega como root e 0777, então o
  entrypoint do serviço copia as ACLs para `/mosquitto/acl`, dentro do
  container, com dono `mosquitto` e permissão 0600. Por isso, depois de editar
  uma ACL é preciso `docker compose restart mosquitto` (um SIGHUP relê a cópia
  antiga).
- A identidade `client` é compartilhada entre operação e suíte E2E e pode
  publicar como o dispositivo. Quando o firmware publicar direto no broker local
  (ADR-009, D4), ele terá identidade própria e a escrita do `client` deve ser
  revista.

### Neutras
- `MQTT_USER`/`MQTT_PASSWORD` saem do `.env.example`: não há usuário e senha.

## Alternativas descartadas

### A) Usuário e senha na 1883
- **Por que foi descartada:** senha em texto claro pela rede, e todos os
  clientes do projeto já falam mTLS; manter dois mecanismos de autenticação só
  aumenta a superfície.

### B) Manter a 9001 com autenticação
- **Por que foi descartada:** nenhum consumidor; credencial embutida em página
  de navegador seria exposta a quem abrisse o painel.

## Validação (stack local, 2026-12-04)

- 1883 e 9001 recusam conexão a partir da rede Docker e estão fechadas no host;
  a porta mTLS no host (8884 na época; hoje `MQTT_HOST_PORT`, padrão 8883) segue aberta. Healthcheck do broker continua `healthy`.
- `client` publica no tópico do rack; fora dele: `Not authorized`.
- `zabbix-client` tentando publicar no rack: `Not authorized`.
- `exporter` não recebe a retida de `status` (o `client` e o `zabbix-client`
  recebem); lê `$SYS`; métricas do exporter seguem em `:9234/metrics`.
- Ponte conectada; heartbeat publicado no broker público chegou ao Zabbix em
  10 s; agent 2 reconectou sozinho após o reinício do broker.
- Suíte E2E completa aprovada com a identidade `client`.

## Referências

- `mosquitto/config/mosquitto.conf`, `acl-local.conf`, `acl-mtls.conf`,
  `scripts/gerar_certs.sh`, `docker-compose.yml` (mosquitto, mosquitto-exporter)
- ADR-001 (broker local), ADR-009 (ingestão e ponte), ADR-010
