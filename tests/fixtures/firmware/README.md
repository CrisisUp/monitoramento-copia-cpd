# Fixtures de payload do firmware

Payloads **copiados do formato gerado pelo firmware** RackMonitor-Elo5
(`lib/notificador_mqtt/notificador_mqtt.cpp`, commit `3a75605`). São a
referência do contrato (ADR-009): se o firmware mudar o payload, estes arquivos
e os schemas em `firmware/` mudam no mesmo ciclo.

Nome: `<tópico>__<cenário>.json`, onde `<tópico>` ∈ `status`, `ambiente`,
`heartbeat`, `lwt` (sufixo do tópico `rack_monitor_ABCD1234/...`).

Casos de borda reproduzidos do código:
- `temp_c`/`umid_pct` = `-999.0` antes da primeira leitura válida do DHT22
  (`src/main.cpp`: `_ultimaTempValida = -999.0f`);
- `ts` = `millis()` em texto quando o relógio não tem hora válida
  (`Relogio::timestampISO`), com `time_source` = `MILLIS`;
- `dist_cm` = `null` quando o ultrassônico não tem leitura (`dist < 0`).
