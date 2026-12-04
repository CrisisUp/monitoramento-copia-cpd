/**
 * @fileoverview Cliente do Zabbix para o NOC 3D e conversão do estado do host
 * no formato da cena.
 *
 * Decisões (ADR-012):
 * - Acesso pelo endpoint de recursos do plugin Zabbix do Grafana
 *   (`/api/datasources/uid/zabbix/resources/zabbix-api`): o plugin chama a API
 *   já autenticado, no servidor, e o navegador usa a sessão do Grafana de quem
 *   está vendo o painel. Nenhuma credencial do Zabbix vai para a página.
 * - Lê os itens do contrato (ADR-009) com o horário do último valor e os
 *   problemas ativos do host só na causa raiz (`skipDependent`, cadeia do
 *   ADR-010).
 * - Nunca inventa valor: dado ausente, velho ou sem medição vira `null` e a
 *   cena mostra "--". "Online" e alertas vêm das triggers do Zabbix, que usam
 *   os limiares do provisionamento; o painel não tem limiares próprios.
 */

/** Itens do contrato que a cena usa (ADR-009). */
export const CHAVES_ITENS = Object.freeze([
  "esp32.temp",
  "esp32.umid",
  "esp32.sensor_dht_ok",
  "esp32.porta",
  "esp32.estado",
  "esp32.modo",
  "esp32.lwt",
  "esp32.heartbeat",
]);

/** Valores da tag `servico` das triggers (configurar_zabbix.py). */
const SERVICO_CONECTIVIDADE = "conectividade";
const SERVICO_CLIMATIZACAO = "climatizacao";

/** Severidades do Zabbix: 2 aviso, 3 média, 4 alta, 5 desastre. */
const SEVERIDADE_CRITICA = 4;
const SEVERIDADE_AVISO = 2;

/**
 * @typedef {{ nome: string, severidade: number, servico: string, chaves: string[] }} Problema
 * @typedef {{ itens: Record<string, { valor: string, clock: number }>, problemas: Problema[] }} Snapshot
 */

/**
 * Raiz do Grafana a partir do endereço da página, servida em
 * `<raiz>/public/grafana-custom/noc/noc3d.html` ('' ou '/grafana', por exemplo).
 * @param {string} caminho
 */
export function raizGrafana(caminho) {
  const i = typeof caminho === "string" ? caminho.indexOf("/public/") : -1;
  return i > 0 ? caminho.slice(0, i) : "";
}

/** URL absoluta (no mesmo servidor) para um caminho da API do Grafana. */
export function urlGrafana(caminhoApi, caminhoPagina) {
  if (/^(https?:)?\/\//.test(caminhoApi) || caminhoApi.startsWith("/"))
    return caminhoApi;
  return `${raizGrafana(caminhoPagina)}/${caminhoApi}`;
}

/**
 * Cria o cliente JSON-RPC do Zabbix via plugin do Grafana.
 * @param {{ url: string, hostname: string, timeoutMs?: number }} config
 */
export function criarClienteZabbix({ url, hostname, timeoutMs = 8000 }) {
  if (!url || typeof url !== "string") {
    throw new TypeError("criarClienteZabbix: url é obrigatória");
  }
  if (!hostname || typeof hostname !== "string" || !hostname.trim()) {
    throw new TypeError("criarClienteZabbix: hostname é obrigatório");
  }

  const urlLimpa = url.trim();
  const hostnameLimpo = hostname.trim();
  const timeoutValido =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000;
  let hostIdCache = null;

  /**
   * Chama um método da API do Zabbix pelo plugin.
   * @param {string} metodo
   * @param {Record<string, unknown>} [params]
   */
  async function chamar(metodo, params = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutValido);
    try {
      // O Grafana espera que os parâmetros do Zabbix sejam enviados na URL
      // (query string) e que o método HTTP seja GET para recursos de datasource.
      const queryParams = new URLSearchParams({
        method: metodo,
        params: JSON.stringify(params),
      });

      const urlCompleta = `${urlLimpa}?${queryParams.toString()}`;

      const resposta = await fetch(urlCompleta, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        signal: controller.signal,
      });

      const corpo = await resposta.json().catch(() => null);
      if (!resposta.ok) {
        const detalhe = corpo?.message || corpo?.error || "";
        throw new Error(
          `HTTP ${resposta.status} em ${metodo}${detalhe ? `: ${detalhe}` : ""}`,
        );
      }
      if (corpo?.error) {
        const e = corpo.error;
        const texto =
          typeof e === "string"
            ? e
            : `${e.message ?? ""} ${e.data ?? ""}`.trim();
        throw new Error(`${metodo}: ${texto}`);
      }
      return corpo?.result;
    } catch (e) {
      if (e?.name === "AbortError") {
        throw new Error(`${metodo}: sem resposta em ${timeoutValido} ms`);
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Retorna o hostid do host configurado (nome exato) ou `null`. */
  async function descobrirHost() {
    const hosts = await chamar("host.get", {
      output: ["hostid"],
      filter: { host: [hostnameLimpo] },
    });
    return Array.isArray(hosts) && hosts[0]?.hostid
      ? String(hosts[0].hostid)
      : null;
  }

  /**
   * Lê os itens do contrato e os problemas ativos do host.
   * @returns {Promise<Snapshot>}
   */
  async function obterSnapshot() {
    if (!hostIdCache) {
      hostIdCache = await descobrirHost();
      if (!hostIdCache) {
        throw new Error(`Host '${hostnameLimpo}' não encontrado no Zabbix`);
      }
    }
    try {
      const [itens, triggers] = await Promise.all([
        chamar("item.get", {
          hostids: hostIdCache,
          output: ["key_", "lastvalue", "lastclock"],
          filter: { key_: CHAVES_ITENS },
        }),
        chamar("trigger.get", {
          hostids: hostIdCache,
          output: ["description", "priority"],
          filter: { value: 1 },
          monitored: true,
          skipDependent: true,
          expandDescription: true,
          selectTags: ["tag", "value"],
          selectItems: ["key_"],
        }),
      ]);
      return converterSnapshot(itens, triggers);
    } catch (e) {
      hostIdCache = null;
      throw e;
    }
  }

  return { chamar, descobrirHost, obterSnapshot };
}

/**
 * Converte as respostas de `item.get` e `trigger.get` no snapshot.
 * @returns {Snapshot}
 */
export function converterSnapshot(itens, triggers) {
  const mapa = {};
  for (const item of Array.isArray(itens) ? itens : []) {
    const clock = Number(item?.lastclock);
    // lastclock 0 = o item nunca recebeu valor.
    if (typeof item?.key_ === "string" && Number.isFinite(clock) && clock > 0) {
      mapa[item.key_] = { valor: String(item.lastvalue ?? ""), clock };
    }
  }
  const problemas = (Array.isArray(triggers) ? triggers : []).map((t) => ({
    nome: String(t?.description ?? ""),
    severidade: Number(t?.priority) || 0,
    servico: (t?.tags ?? []).find((x) => x?.tag === "servico")?.value ?? "",
    chaves: (t?.items ?? []).map((i) => String(i?.key_ ?? "")),
  }));
  return { itens: mapa, problemas };
}

function numero(item) {
  if (!item) return null;
  const n = Number.parseFloat(item.valor);
  return Number.isFinite(n) ? n : null;
}

/**
 * Converte o snapshot no formato da cena. Sem invenção: o que não se sabe é `null`.
 * @param {Snapshot | null} snapshot  `null` = Zabbix inacessível.
 * @param {{ hostname?: string, servidores?: Array<{ id?: string, nome?: string }> }} [opcoes]
 */
export function montarDadosOperacionais(
  snapshot,
  { hostname = "", servidores = [] } = {},
) {
  const itens = snapshot?.itens ?? {};
  const problemas = snapshot?.problemas ?? [];
  const recebeuAlgo = Object.keys(itens).length > 0;

  const semConectividade = problemas.some(
    (p) => p.servico === SERVICO_CONECTIVIDADE,
  );
  const online = Boolean(snapshot) && recebeuAlgo && !semConectividade;

  // Clima sem medição: /ambiente parado ou DHT22 inválido (o último valor
  // guardado é velho). As triggers de clima no Zabbix decidem os alertas.
  const ambienteParado = problemas.some(
    (p) =>
      p.servico === SERVICO_CLIMATIZACAO &&
      p.chaves.some((k) => k.includes("/ambiente")),
  );
  const dhtInvalido = numero(itens["esp32.sensor_dht_ok"]) === 0;
  const climaValido = online && !ambienteParado && !dhtInvalido;

  const porta = numero(itens["esp32.porta"]);
  const invasao = problemas.some((p) => p.chaves.includes("esp32.estado"));

  const resumo = {
    critico: problemas.some((p) => p.severidade >= SEVERIDADE_CRITICA),
    aviso: problemas.some(
      (p) =>
        p.severidade >= SEVERIDADE_AVISO && p.severidade < SEVERIDADE_CRITICA,
    ),
    lista: problemas.map((p) => p.nome),
  };

  return {
    hostname,
    ambiente: {
      online,
      temperatura: climaValido ? numero(itens["esp32.temp"]) : null,
      umidade: climaValido ? numero(itens["esp32.umid"]) : null,
      porta: porta === null ? null : porta !== 0 ? 1 : 0,
      invasoes: invasao ? 1 : 0,
      estado: itens["esp32.estado"]?.valor ?? null,
      modo: itens["esp32.modo"]?.valor ?? null,
      // O firmware não tem sensor de energia nem de água: a cena mostra "--".
      energia: null,
      agua: null,
    },
    problemas: resumo,
    // Os servidores do rack não são monitorados: aparecem sem estado (cinza).
    servidores: servidores.map((s, i) => ({
      id: String(s?.id ?? `srv-${i + 1}`),
      nome: String(s?.nome ?? `SRV-${String(i + 1).padStart(2, "0")}`),
      estado: "sem-dados",
      cpu: null,
    })),
  };
}
