# ADR-010: Dado velho, reentrega de retidas e causa raiz da falta de telemetria

- **Status:** Aceito (por delegação do responsável, 2026-12-04)
- **Data:** 2026-12-04
- **Autores:** [a preencher]
- **Contexto do projeto:** correção pós-auditoria (etapa 2 de 6), complementa o ADR-009

## Contexto

Depois do ADR-009, o Zabbix assina os tópicos do firmware e detecta o ESP32
mudo por `nodata` do heartbeat e pelo LWT. A etapa 2 procurou os casos em que o
Zabbix ainda mostraria **dado velho como se fosse atual**, ou alarmaria o
sintoma errado. Foram confirmados três, na stack local:

1. **Reentrega de retidas.** Ao reconectar (agent 2 ou ponte), o broker reentrega
   as mensagens retidas (`status`, `ambiente`, `status/lwt`). Teste: reiniciar
   só o agent, sem publicar nada, regravou temperatura, estado e `online` como
   leituras de "há 19 s". Com o ESP32 morto, cada reconexão "refrescaria" a
   última temperatura e o `online`.
2. **`/ambiente` parado com heartbeat vivo.** As triggers de clima usam
   `min(…,1m)`; sem leituras novas elas ficam presas no último estado e nada
   avisa que o clima deixou de ser medido.
3. **Causa raiz.** Se a ponte com o broker público ou o próprio coletor (agent 2)
   caem, o único alarme era "Sem heartbeat": o operador procuraria defeito no
   ESP32, que pode estar perfeito.

## Decisão

### D1. Descartar mensagem repetida nos itens mestres

Os itens mestres `mqtt.get` ganham o pré-processamento *Discard unchanged*. Uma
mensagem real do firmware nunca é idêntica à anterior (todas trazem `ts`; o
heartbeat traz `uptime_s`), então mensagem idêntica = reentrega. O estado da
ponte só é publicado quando muda, então a regra também vale para ele.

### D2. Trigger de `/ambiente` parado

`nodata(<mestre /ambiente>,{$ESP32.SEM_DADOS})=1` ("Sem leituras do /ambiente há
2m"), serviço `climatizacao`, dependente da liveness. Usa o item mestre, que
recebe toda mensagem, inclusive as com `-999` (descartadas nos itens de clima).

### D3. Monitorar o caminho do dado e torná-lo a raiz das dependências

| Trigger | Fonte | Expressão |
|---|---|---|
| Coletor MQTT (agent 2) indisponível | item interno `zabbix[host,active_agent,available]` | `last()=2` |
| Ponte desconectada há mais de `{$PONTE.TEMPO}` (1m) | `$SYS/broker/connection/cpd-ponte-emqx/state` (retido, publicado pelo Mosquitto) | `last()=0 and nodata(,{$PONTE.TEMPO})=1` |

Cadeia: `agente` ← `ponte` ← `lwt_offline` ← `sem_heartbeat` ← segurança e
clima. A janela de 1 min da ponte ignora quedas curtas (reinício do broker) e
ainda vence os 2 min do heartbeat. O agent 2 avisa o servidor a cada 15 s
(`ZBX_HEARTBEAT_FREQUENCY`), pelo mesmo motivo: com o padrão de 60 s a queda do
coletor levava ~130 s para ser vista e empatava com o sintoma.

## Consequências

### Positivas
- Reconexões não fabricam leituras: um ESP32 morto continua aparecendo morto.
- Clima sem medição passa a alarmar.
- A falta de telemetria aponta o elo quebrado (coletor, ponte ou dispositivo).

### Negativas
- *Discard unchanged* guarda o valor anterior na memória do servidor: logo após
  reiniciar o **zabbix-server**, a primeira reentrega de cada tópico é aceita.
  O `nodata` do heartbeat (não retido) não é afetado.
- Simuladores e testes precisam variar o payload (`ts` do momento), como o
  firmware faz; a suíte E2E já carimba o `ts`.
- Um aviso de vida do agent a cada 15 s (custo desprezível).

### Neutras
- Três itens novos no host (`mqtt.get` da ponte, `cpd.ponte_emqx`,
  disponibilidade do agent) e a macro `{$PONTE.TEMPO}`.
- As triggers de coletor e ponte não estão na suíte E2E (exigem derrubar
  containers); foram validadas à parte, como registrado abaixo.

## Alternativas descartadas

### A) Rejeitar mensagem antiga pelo `ts` do payload
- **Por que foi descartada:** `ts` não tem fuso e pode estar em `MILLIS`
  (relógio não sincronizado); comparar com o relógio do servidor geraria falsos
  descartes. A igualdade com a mensagem anterior é exata e não depende de relógio.

### B) Deixar de reter mensagens no firmware
- **Por que foi descartada:** exige mudar o firmware e perde o estado inicial
  para painéis que conectam depois (NOC). A retenção é útil; o erro era tratá-la
  como leitura nova.

### C) Alarmar a ponte em qualquer queda (`last()=0`)
- **Por que foi descartada:** validado na prática: cada reinício do broker gerou
  um alarme de 1 s. Ruído treina o operador a ignorar o alarme.

## Validação (stack local, 2026-12-04)

- **Reentrega:** reinício do agent e reinício do broker não regravaram
  temperatura, estado nem LWT (antes da mudança, regravavam).
- **Ponte:** sessão tomada no broker público → estado 0 → cada queda gravada e
  convertida em evento; queda sustentada (DNS do broker apontado para endereço
  morto): sem alarme aos 45 s, alarme aos 105 s, OK ~8 s após reconectar.
- **Coletor:** agent parado → alarme em 54 s (129 s com o padrão de 60 s);
  OK ~60 s após voltar.
- **`/ambiente` parado:** cenário `ambiente` da suíte E2E.

## Referências

- ADR-009 (contrato e ingestão), `configurar_zabbix.py` (`TRIGGERS`, `fontes()`),
  `mosquitto/config/conf.d/ponte-emqx.conf` (`notifications`),
  `docker-compose.yml` (`ZBX_HEARTBEAT_FREQUENCY`), `scripts/suite_testes_rack.py`
- Zabbix 7.0: pré-processamento *Discard unchanged*; item interno
  `zabbix[host,active_agent,available]`; função `nodata()`
