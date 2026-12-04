# ADR-012: NOC 3D lê o Zabbix pelo plugin do Grafana e nunca inventa dado

- **Status:** Aceito (por delegação do responsável, 2026-12-04)
- **Data:** 2026-12-04
- **Autores:** [a preencher]
- **Contexto do projeto:** correção pós-auditoria (etapa 5 de 6); complementa o
  ADR-004 (NOC 3D via iframe)

## Contexto

O painel 3D (`grafana/noc/noc3d.html`) não mostrava nenhum dado real:

1. `forcarMock: true` fixo na página: a cena era alimentada por um gerador
   simulado no navegador.
2. Sem o mock, também não chegaria ao Zabbix: procurava o host `esp32-cpd`
   (removido no ADR-009), usava um caminho de proxy inexistente (`Not found`),
   não se autenticava (`Not authorized` pelo proxy do datasource) e pedia chaves
   fora do contrato (`esp32.temp_c`, `esp32.energia`…).

Pior que inútil, ele enganava:

- **Valores de enfeite:** dado ausente virava 22,5 °C, 48 % e `online = true`
  fixo; um ESP32 morto aparecia saudável.
- **Limiares próprios** (30/35 °C) diferentes dos do Zabbix e do firmware
  (28/32 °C): com 33,7 °C o Zabbix alarma e o painel mostrava normal.
- **Troca silenciosa para mock:** uma falha do Zabbix ativava o simulado para
  sempre, sinalizado só pela palavra "MOCK" no canto.
- **Servidor inventado** (`SRV-01`, verde, CPU 30 %) e energia "OK" sem sensor.

## Decisão

1. **Acesso pelo endpoint de recursos do plugin Zabbix**
   (`<raiz do Grafana>/api/datasources/uid/zabbix/resources/zabbix-api`). O
   plugin chama a API já autenticado, no servidor, com a credencial do
   datasource; o navegador usa a sessão do Grafana de quem vê o painel. Nenhuma
   credencial do Zabbix vai para a página. O plugin só aceita métodos de
   leitura. A raiz é calculada pelo endereço da página, então funciona com o
   Grafana em subcaminho (`/grafana`, IIS).
2. **O painel lê o estado que o Zabbix já calculou:** os itens do contrato
   (ADR-009) com o horário do último valor e os **problemas ativos** do host,
   só na causa raiz (`skipDependent`, cadeia do ADR-010).
3. **Nada é inventado; o que não se sabe é "--":**
   - *online* = há dado recebido e nenhum problema com `servico=conectividade`
     (coletor, ponte, LWT, heartbeat);
   - temperatura/umidade somem se o rack está offline, se o `/ambiente` parou ou
     se o DHT22 está inválido (o último valor guardado é velho);
   - alerta e crítico na cena vêm da severidade dos problemas ativos (aviso/média
     e alta); a invasão é a trigger sobre `esp32.estado`;
   - energia e água não têm sensor no firmware: "--"; os servidores do rack não
     são monitorados: aparecem sem cor de estado.
4. **Sem Zabbix, a cena vai para "sem dados"** e o badge diz "Zabbix
   indisponível (N× seguidas): motivo"; o loop segue tentando e volta sozinho.
5. **Simulado só quando pedido** (`?mock=1`), com o badge "SIMULADO (não é o rack
   real)". Nunca é ativado por falha.

## Consequências

### Positivas
- O painel e o Zabbix não podem mais discordar: os limiares são só os do
  provisionamento (`.env`, ADR-009/etapa 4).
- ESP32 mudo, clima sem medição e Zabbix fora do ar aparecem como tais.
- Nenhuma credencial no HTML; quem não tem sessão no Grafana recebe 401.

- Sai `js/integracao/schema.js`: validava o payload do firmware, que o painel
  não lê mais (lê o que o Zabbix calculou); não era importado por nenhum módulo.

### Negativas
- A página só funciona servida pelo Grafana e com sessão aberta (aberta fora
  dele, mostra "Zabbix indisponível: HTTP 401"). Para demonstrar sem Zabbix,
  `?mock=1`.
- Cada tela do NOC faz 3 chamadas à API a cada 3 s (custo baixo; ajustável por
  `intervaloMs`).
- A cena tem elementos sem fonte de dados (energia, água, servidores), mostrados
  como desconhecidos. Ganham cor quando houver sensor ou monitoramento.

## Alternativas descartadas

### A) Token da API do Zabbix na página
- **Por que foi descartada:** qualquer um que abrisse o painel leria o token no
  código-fonte, com acesso direto à API.

### B) Recalcular alertas no navegador com as macros do Zabbix
- **Por que foi descartada:** duplica a lógica das triggers (janelas `min(…,1m)`,
  dependências) e volta a permitir divergência. O Zabbix já calcula.

### C) Manter o fallback automático para mock com aviso maior
- **Por que foi descartada:** dado simulado na tela de operação, numa falha, é
  exatamente quando o operador mais precisa saber que não há dado.

## Validação (stack local, 2026-12-04)

Com o `zabbix.js` real contra o Grafana, autenticado por sessão:
- ESP32 sem heartbeat: `online=false`, temperatura `null`, motivo "Sem heartbeat
  há 2m" (o painel antigo mostraria 24,1 °C online).
- Heartbeat e `/ambiente` publicados: `online=true`, 24,1 °C, sem alertas.
- `/ambiente` a 33,7 °C: crítico pela trigger de 32 °C.
- Usuário **Viewer**: lê; `host.update` pelo mesmo endpoint: "API method is not
  allowed"; sem sessão: 401.
- Edge headless: logado, badge "Zabbix | 24.1°C | porta fechada" e a cena com o
  dado real; sem sessão, "Zabbix indisponível… HTTP 401"; `?mock=1`, "SIMULADO".

## Referências

- `grafana/noc/js/integracao/{zabbix,polling,status,mock}.js`, `grafana/noc/js/main.js`,
  `grafana/noc/js/cena.js` (`problemas`, servidor `sem-dados`)
- `tests/noc/js/integracao/`
- ADR-004, ADR-009, ADR-010; plugin alexanderzobnin-zabbix-app 6.x
