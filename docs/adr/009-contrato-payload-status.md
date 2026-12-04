# ADR-009: Contrato de telemetria baseado no firmware real e ingestão por assinatura

- **Status:** Aceito (por delegação do responsável, 2026-12-02)
- **Data:** 2026-12-02
- **Autores:** [a preencher]
- **Contexto do projeto:** correção pós-auditoria (etapa 1 de 6)

## Contexto

A auditoria de 2026-12-02 comparou este repositório com o **código-fonte do
firmware** (`RackMonitor-Elo5`, PlatformIO, commit `3a75605` de 2026-10-28,
`lib/notificador_mqtt/notificador_mqtt.cpp`; a versão Wokwi `sketch.ino` v6.4
tem o mesmo comportamento). Fatos verificados no código:

| Tópico (firmware) | Quando publica | Retain | Conteúdo relevante |
|---|---|---|---|
| `rack_monitor_ABCD1234/status` | **só quando muda** `estado`, `modo` ou `porta` (e uma vez ao conectar) | sim | `porta`/`luz`/`ativo` **boolean**, `dist_cm` **pode ser `null`**, contadores, flags, `temp_c`/`umid_pct` (cópia do momento) |
| `rack_monitor_ABCD1234/ambiente` | a cada **30 s** | sim | `temp_c`, `umid_pct`, `estado` (`OK`/`ALERTA`/`CRITICO`), flags, `sensor_dht_ok`, `limiares` |
| `rack_monitor_ABCD1234/heartbeat` | a cada **30 s** | **não** | `ts`, `uptime_s`, `time_source` |
| `rack_monitor_ABCD1234/status/lwt` | ao conectar / pelo broker na queda | sim | `{"status":"online"}` / `{"status":"offline"}` |

O firmware publica no broker **público** `broker.emqx.io:1883`, sem TLS e sem autenticação
(`include/secrets.example.h`).

Divergências em relação a este repositório:

1. **Nenhum dispositivo publica em `elo5/esp32-rack-01/status`**, o tópico que o
   Zabbix lê. Nesta máquina, só a suíte E2E publica nele. Hoje o Zabbix
   **monitora apenas dados de teste**. Não existe firmware para `esp32-porta-01`
   (`panico`, `presenca` e `ultimo_nfc` não existem em nenhum código).
2. A temperatura no Zabbix vem de `status`, que **não é republicado quando só a
   temperatura muda**. Um superaquecimento sem mudança de porta ou estado não
   chegaria ao Zabbix.
3. `porta` é boolean; o trigger compara com `"ABERTA"` e **nunca dispara**.
4. `status-schema.json` também diverge do firmware: exige `nonce` (o firmware
   não envia) e não aceita `dist_cm: null` (o firmware envia).
5. O *external check* `mqtt_status.sh` (`mosquitto_sub -C 1 -W 1` a cada 30 s)
   só enxerga a mensagem retida. Ele não vê o heartbeat (não retido) e repete
   para sempre o último status, então **`nodata()` nunca detecta o ESP32 morto**.
   Mudanças rápidas (porta abre e fecha em menos de 30 s) se perdem.

## Decisão

### D1. Fonte da verdade = código do firmware

O contrato é o que o firmware **efetivamente publica**. Os schemas em
`firmware/` passam a descrevê-lo, com um arquivo por tópico (`status`, `ambiente`,
`heartbeat`, `lwt`). Correções: `nonce` sai de `required`, e `dist_cm` aceita
`null`. Fixtures de teste usam payloads copiados do firmware. Qualquer mudança
de payload no firmware exige atualizar o schema no mesmo ciclo.

### D2. Cada dado vem do tópico certo

| Item Zabbix | Tópico | Observação |
|---|---|---|
| `esp32.temp`, `esp32.umid`, `esp32.ambiente`, `esp32.sensor_dht_ok` | `/ambiente` | fresco a cada 30 s |
| `esp32.porta`, `esp32.estado`, `esp32.modo`, `esp32.invasoes`, `esp32.ativo` | `/status` | por evento |
| `esp32.heartbeat` (uptime) | `/heartbeat` | liveness |
| `esp32.lwt` | `/status/lwt` | queda imediata |

Os campos boolean viram unsigned 0/1 via pré-processamento *Boolean to decimal*.
Exemplo de trigger: `last(/esp32-rack-01/esp32.porta)=1`.

### D3. Ingestão por assinatura: Zabbix agent 2 + plugin MQTT

O *external check* é substituído por itens `mqtt.get` (Zabbix agent 2, checagem
ativa), que **assinam** o tópico e registram **cada mensagem**. Isso resolve
de uma vez o heartbeat, o dado velho e os eventos curtos. Não há alternativa
sem assinatura que veja mensagens não retidas.

- Sem telemetria: `nodata(/esp32-rack-01/esp32.heartbeat,{$ESP32.SEM_DADOS})=1`
  (heartbeat a cada 30 s, macro em 2 min).
- Offline imediato: `find(/esp32-rack-01/esp32.lwt,,"like","offline")=1`.
- Os triggers de segurança e de clima dependem do trigger de liveness (isso já existe).

### D4. Caminho do dado até o broker local

**Curto prazo:** ativar a ponte `mosquitto/config/bridge.conf.example`
(`broker.emqx.io` → local, só leitura) e o Zabbix assina os tópicos locais.
**Destino:** o firmware publica direto no broker local com mTLS. Isso exige
mudar o firmware e será decidido num ADR próprio, pois o broker público expõe a
telemetria e os comandos do rack a qualquer pessoa na internet.

### D5. Uma única ferramenta de provisionamento

`configurar_zabbix.py` é o único dono de hosts, itens e triggers.
`scripts/criar_triggers_rack.py` é removido. Os YAML em `zabbix/` passam a ser só
exportação gerada pelo script. O host `esp32-porta-01` e o template legado
`esp32-cpd` saem até existir firmware para eles. A suíte E2E localiza triggers
**pelo nome** e publica **payloads reais do firmware** nos tópicos reais.

## Consequências

### Positivas
- O Zabbix passa a monitorar o dispositivo real, não dados de teste.
- O ESP32 morto, a queda de rede e a ponte parada passam a gerar alerta.
- O superaquecimento é detectado mesmo sem mudança de porta ou estado.
- Eventos curtos de porta deixam de se perder.

### Negativas
- Um container novo (agent 2) e a configuração de sessão MQTT do plugin.
- Os itens mudam de tipo e de chave: o histórico atual (que é só de teste) é descartado.
- Enquanto D4 estiver no curto prazo, a origem dos dados é um broker público
  (risco aceito temporariamente e documentado).

### Neutras
- O `mqtt_status.sh` e a imagem `zabbix-server-custom` deixam de ser necessários.

## Alternativas descartadas

### A) Manter o external check e detectar dado velho por `nonce` ou `ts`
- **Por que foi descartada:** o firmware não envia `nonce`; `ts` não tem fuso e
  pode ser `MILLIS`; o heartbeat não é retido e o external check nunca o vê.

### B) Mudar o firmware para enviar `"ABERTA"`/`"FECHADA"`
- **Por que foi descartada:** boolean é o tipo correto; o Zabbix converte nativamente.

### C) Um serviço próprio (Python) assinando o MQTT e usando `zabbix_sender`
- **Por que foi descartada:** é mais código para manter. O agent 2 é suportado
  oficialmente e faz o mesmo. Fica como plano B se a sessão TLS do plugin não
  atender (ver Q1).

## Questões em aberto

1. ~~Validar que o plugin MQTT do agent 2 (7.0) conecta com certificado cliente
   no listener 8883.~~ **Resolvida em 2026-12-04:** o agent 2 7.0.32 conectou em
   `tls://cpd-mosquitto:8883` com a sessão `cpd` (`TLSCAFile`, `TLSCertFile`,
   `TLSKeyFile`) e reconectou sozinho após reinício do broker. A alternativa C
   não é necessária. A API 7.0 exige `delay=0` nos itens `mqtt.get`.
2. Decidir o ADR de migração do firmware para o broker local (D4 – destino).
3. `docs/protocolo-mqtt.md` descreve um "firmware v8.3" com `nonce` e comandos
   HMAC, mas **nenhum código-fonte disponível implementa isso**: o `sketch.ino`
   declara v7.3, e a versão modular `RackMonitor-Elo5` (commit `3a75605`) não
   tem `nonce`. O contrato segue o código disponível. Se o código da v8.3 for
   localizado, atualizar `tests/fixtures/firmware/` e os schemas no mesmo commit.

## Implementação

- Etapa 1 (contrato): schemas por tópico em `firmware/{status,ambiente,heartbeat,lwt}-schema.json`
  (v2.0.0), fixtures em `tests/fixtures/firmware/`, testes em
  `tests/test_contrato_firmware.py`.
- Etapa 1 (ingestão): serviço `zabbix-agent2` no compose com a sessão MQTT em
  `zabbix/agent2/mqtt-cpd.conf`; ponte em `mosquitto/config/conf.d/ponte-emqx.conf`
  (tópicos locais `publico/rack_monitor_ABCD1234/...`, estado da ponte em
  `$SYS/broker/connection/cpd-ponte-emqx/state`); `configurar_zabbix.py` reescrito
  de forma declarativa (`ITENS`, `TRIGGERS`), migra o host antigo (recria itens
  cujo mestre mudou, remove itens/triggers fora do contrato e os hosts
  `esp32-porta-01`/`esp32-cpd`); `scripts/criar_triggers_rack.py` removido.
- Validação na stack local (2026-12-04), publicando as fixtures do firmware:
  valores corretos em todos os itens; `-999` e `dist_cm: null` descartados sem
  item "não suportado"; triggers de invasão, porta (após `{$PORTA.TEMPO}`),
  sensor DHT, temperatura sustentada, LWT offline e falta de heartbeat
  dispararam e normalizaram; a dependência suprimiu o alerta de temperatura
  enquanto a crítica estava ativa. Caminho completo verificado com um heartbeat
  publicado no broker público (chegou ao Zabbix em 7 s).
- Etapa 1 (E2E): `scripts/suite_testes_rack.py` reescrita conforme D5: publica as
  fixtures do firmware nos tópicos reais, localiza as triggers pelo nome a partir
  de `configurar_zabbix.TRIGGERS`, simula o `/ambiente` e o `/heartbeat`
  periódicos e restaura as mensagens retidas no fim. 6 cenários (invasão, porta,
  clima, sensor, LWT, heartbeat) cobrem as 7 triggers não suprimidas por
  dependência; aprovada na stack local em 2026-12-04 (~7 min, dominada pelas
  janelas reais de `{$PORTA.TEMPO}`, `min(…,1m)` e `{$ESP32.SEM_DADOS}`).
- A imagem `zabbix-server-custom` (e o `mqtt_status.sh`) foi removida: o
  servidor usa a imagem oficial `zabbix/zabbix-server-pgsql:alpine-7.0-latest`.
- O trigger de temperatura usa `min(...,1m)`: só alarma temperatura alta
  sustentada por um minuto (duas leituras do `/ambiente`), não leitura isolada.

## Referências

- Firmware: `RackMonitor-Elo5/lib/notificador_mqtt/notificador_mqtt.cpp`,
  `include/config.h`, `include/secrets.example.h`
- `firmware/status-schema.json`, `docs/protocolo-mqtt.md`
- `zabbix/template_esp32_rack_01.yaml`, `configurar_zabbix.py`,
  `scripts/criar_triggers_rack.py`, `scripts/suite_testes_rack.py`,
  `zabbix-server-custom/Dockerfile`, `mosquitto/config/bridge.conf.example`
- ADR-001, ADR-002, ADR-003
