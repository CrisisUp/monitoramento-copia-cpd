/**
 * @fileoverview Cliente da API do Zabbix via proxy do datasource do Grafana e
 * normalizador de telemetria operacional para a cena NOC 3D.
 *
 * Decisões de design:
 * - Não chama `user.login` por padrão: o proxy do Grafana autentica pelo datasource.
 * - Suporta `token` opcional (via `Authorization: Bearer <token>`) caso um proxy
 *   ou endpoint exija autenticação explícita.
 * - `host.get` usa `search` com array e `searchWildcardsEnabled: true`, preferindo
 *   correspondência exata (case-insensitive) quando houver múltiplos resultados.
 * - `listarHosts()` auxilia no diagnóstico quando o `hostname` configurado não existe.
 * - Erros JSON-RPC viram `Error` com `mensagem — data` e `codigo`, limpando o cache
 *   do `hostId` quando necessário para permitir redescoberta no `polling.js`.
 * - `montarDadosOperacionais` preenche de forma determinística e segura todos os
 *   campos obrigatórios do schema (`ambiente`, `temp_c`, `umid_pct`,
 *   `taxa_temp_alerta`, `critico_umid`, `alerta_umid`, `critico_temp`,
 *   `alerta_temp`, `rearmes`, `acessos`, `ip`, `ativo`, `estado`, `modo`, `ts`,
 *   `time_source`, `nonce`, `dist_cm`) e demais sensores ambientais.
 */

const TEMP_PADRAO_C = 22.5;
const UMID_PADRAO_PCT = 48.0;
const LIMIAR_TEMP_ALERTA_C = 30;
const LIMIAR_TEMP_CRITICO_C = 35;
const LIMIAR_UMID_MIN_PCT = 25;
const LIMIAR_UMID_MAX_PCT = 75;
const LIMIAR_UMID_CRIT_MIN_PCT = 15;
const LIMIAR_UMID_CRIT_MAX_PCT = 85;

const CHAVES_ITENS = Object.freeze([
  'esp32.umid_pct',
  'esp32.temp_c',
  'esp32.ambiente',
  'esp32.taxa_temp_alerta',
  'esp32.critico_umid',
  'esp32.alerta_umid',
  'esp32.critico_temp',
  'esp32.alerta_temp',
  'esp32.rearmes',
  'esp32.acessos',
  'esp32.ip',
  'esp32.ativo',
  'esp32.temp',
  'esp32.umid',
  'esp32.porta',
  'esp32.modo',
  'esp32.estado',
  'esp32.distancia',
  'esp32.dist_cm',
  'esp32.invasoes',
  'esp32.luz',
  'esp32.agua',
  'esp32.energia',
  'esp32.ts',
  'esp32.timestamp',
  'esp32.time_source',
  'esp32.timeSource',
  'esp32.nonce',
]);

let contadorNonceFallback = 0;

/**
 * Converte valores heterogêneos em booleano (`true` / `false`), com suporte a valor padrão.
 * @param {unknown} valor
 * @param {boolean} [padrao=false]
 * @returns {boolean}
 */
function normalizarBooleano(valor, padrao = false) {
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor !== 0 : padrao;
  if (typeof valor === 'string') {
    const limpo = valor.trim().toLowerCase();
    if (limpo === '') return padrao;
    if (['1', 'true', 'on', 'ativo', 'online', 'sim'].includes(limpo)) return true;
    if (['0', 'false', 'off', 'inativo', 'offline', 'nao', 'não'].includes(limpo)) return false;
  }
  return padrao;
}

/**
 * Converte valores heterogêneos (booleanos, números, `'0'`/`'1'`, `'true'`/`'false'`) em `1` ou `0`.
 * @param {unknown} valor
 * @param {0 | 1} [padrao=0]
 * @returns {0 | 1}
 */
function normalizarBinario(valor, padrao = 0) {
  if (valor === null || valor === undefined) return padrao;
  if (typeof valor === 'boolean') return valor ? 1 : 0;
  if (typeof valor === 'number') return Number.isFinite(valor) && valor !== 0 ? 1 : 0;
  if (typeof valor === 'string') {
    const limpo = valor.trim().toLowerCase();
    if (limpo === '') return padrao;
    if (['1', 'true', 'aberta', 'on', 'alerta', 'critico', 'crítico', 'sim'].includes(limpo)) {
      return 1;
    }
    if (['0', 'false', 'fechada', 'off', 'normal', 'ok', 'nao', 'não'].includes(limpo)) {
      return 0;
    }
  }
  return padrao;
}

/**
 * Converte um valor em número finito ou `null` quando vazio/inválido.
 * @param {unknown} valor
 * @returns {number | null}
 */
function normalizarNumero(valor) {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string') {
    const limpo = valor.trim();
    if (limpo === '') return null;
    const parsed = Number.parseFloat(limpo);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Converte um valor numérico em contador inteiro não negativo (`0` quando ausente/inválido).
 * @param {unknown} valor
 * @returns {number}
 */
function normalizarContador(valor) {
  const num = normalizarNumero(valor);
  return num !== null && num > 0 ? Math.floor(num) : 0;
}

/**
 * Retorna string não vazia ou um valor padrão.
 * @param {unknown} valor
 * @param {string} padrao
 * @returns {string}
 */
function normalizarTexto(valor, padrao) {
  if (typeof valor === 'string') {
    const limpo = valor.trim();
    if (limpo !== '') return limpo;
  } else if (typeof valor === 'number' && Number.isFinite(valor)) {
    return String(valor);
  }
  return padrao;
}

/**
 * Resolve o `nonce` a partir do item do Zabbix (número inteiro ou string não vazia)
 * ou gera um contador incremental local quando ausente.
 * @param {unknown} valorBruto
 * @returns {number | string}
 */
function resolverNonce(valorBruto) {
  const comoNumero = normalizarNumero(valorBruto);
  if (comoNumero !== null) {
    return Math.max(0, Math.floor(comoNumero));
  }
  if (typeof valorBruto === 'string') {
    const limpo = valorBruto.trim();
    if (limpo !== '') return limpo;
  }
  contadorNonceFallback += 1;
  return contadorNonceFallback;
}

/**
 * Cria um cliente JSON-RPC para consultar hosts e itens do Zabbix via proxy do Grafana.
 * @param {{ url: string, hostname: string, timeoutMs?: number, token?: string }} config
 */
export function criarClienteZabbix({ url, hostname, timeoutMs = 8000, token = '' }) {
  if (!url || typeof url !== 'string') {
    throw new TypeError('criarClienteZabbix: url é obrigatória e deve ser uma string');
  }
  if (!hostname || typeof hostname !== 'string') {
    throw new TypeError('criarClienteZabbix: hostname é obrigatório e deve ser uma string');
  }

  const urlLimpa = url.trim();
  const hostnameLimpo = hostname.trim();
  const timeoutValido = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 8000;
  const tokenLimpo = typeof token === 'string' ? token.trim() : '';

  let hostIdCache = null;
  let requisicaoId = 1;

  /**
   * Executa uma chamada JSON-RPC 2.0 contra o endpoint configurado.
   * @param {string} metodo
   * @param {Record<string, unknown>} [params={}]
   * @returns {Promise<unknown>}
   */
  async function chamar(metodo, params = {}) {
    if (!metodo || typeof metodo !== 'string') {
      throw new TypeError('chamar: método JSON-RPC é obrigatório');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutValido);

    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (tokenLimpo !== '') {
      headers.Authorization = `Bearer ${tokenLimpo}`;
    }

    try {
      const resposta = await fetch(urlLimpa, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        signal: controller.signal,
        body: JSON.stringify({
          jsonrpc: '2.0',
          method: metodo,
          params,
          id: requisicaoId++,
        }),
      });

      if (!resposta.ok) {
        throw new Error(`HTTP ${resposta.status} em ${metodo}`);
      }

      const data = await resposta.json();
      if (data && data.error) {
        const detalhe = data.error.data ? ` — ${data.error.data}` : '';
        const err = new Error(`${metodo}: ${data.error.message}${detalhe}`);
        err.codigo = data.error.code;
        err.data = data.error.data;
        throw err;
      }

      return data ? data.result : null;
    } catch (e) {
      if (e && e.name === 'AbortError') {
        const timeoutErr = new Error(`${metodo}: timeout (${timeoutValido}ms)`);
        timeoutErr.codigo = 'TIMEOUT';
        throw timeoutErr;
      }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Descobre o `hostid` correspondente a `hostname`. Retorna `null` se não encontrado.
   * @returns {Promise<string | null>}
   */
  async function descobrirHost() {
    const hosts = await chamar('host.get', {
      output: ['hostid', 'host', 'name', 'status'],
      search: { host: [hostnameLimpo] },
      searchWildcardsEnabled: true,
    });

    if (!Array.isArray(hosts) || hosts.length === 0) {
      return null;
    }

    const alvoLower = hostnameLimpo.toLowerCase();
    const exato = hosts.find((h) => String(h?.host ?? '').toLowerCase() === alvoLower);
    const escolhido = exato || hosts[0];
    return escolhido?.hostid ? String(escolhido.hostid) : null;
  }

  /**
   * Lista hosts visíveis para diagnóstico quando o host configurado não é localizado.
   * @returns {Promise<Array<{ hostid: string, host: string }>>}
   */
  async function listarHosts() {
    const resultado = await chamar('host.get', {
      output: ['hostid', 'host'],
    });
    return Array.isArray(resultado) ? resultado : [];
  }

  /**
   * Busca os últimos valores dos itens monitorados do ESP32 para o host configurado.
   * @param {string | null} [hostIdOverride]
   * @returns {Promise<Array<{ key_: string, lastvalue: string }>>}
   */
  async function obterItens(hostIdOverride = null) {
    let hostIdAlvo = hostIdOverride ? String(hostIdOverride) : hostIdCache;

    if (!hostIdAlvo) {
      hostIdAlvo = await descobrirHost();
      if (!hostIdAlvo) {
        const err = new Error(`Host '${hostnameLimpo}' não encontrado no Zabbix`);
        err.codigo = 'HOST_NAO_ENCONTRADO';
        throw err;
      }
      if (!hostIdOverride) {
        hostIdCache = hostIdAlvo;
      }
    }

    try {
      const itens = await chamar('item.get', {
        hostids: hostIdAlvo,
        output: ['key_', 'lastvalue'],
        filter: { key_: CHAVES_ITENS },
      });
      return Array.isArray(itens) ? itens : [];
    } catch (e) {
      if (!hostIdOverride) {
        hostIdCache = null;
      }
      throw e;
    }
  }

  /**
   * Limpa o `hostId` em cache para forçar nova descoberta no próximo `obterItens()`.
   */
  function esquecerHost() {
    hostIdCache = null;
  }

  /**
   * Retorna o `hostId` atualmente em cache ou `null`.
   * @returns {string | null}
   */
  function obterHostId() {
    return hostIdCache;
  }

  return {
    chamar,
    descobrirHost,
    buscarItens: obterItens,
    listarHosts,
    obterItens,
    esquecerHost,
    obterHostId,
  };
}

/**
 * Converte a lista de itens retornados pelo Zabbix (ou pelo gerador mock)
 * no formato operacional esperado pelo validador de schema e pela cena 3D.
 * @param {Array<{ key_?: string, lastvalue?: unknown }>} items
 * @param {{ hostname?: string }} [opcoes]
 */
export function montarDadosOperacionais(items, { hostname = 'esp32-cpd' } = {}) {
  const mapa = Object.create(null);

  if (Array.isArray(items)) {
    for (const item of items) {
      if (item && typeof item.key_ === 'string' && item.key_.trim() !== '') {
        mapa[item.key_.trim()] = item.lastvalue;
      }
    }
  }

  const ip = normalizarTexto(mapa['esp32.ip'], '0.0.0.0');

  const tempBruta = normalizarNumero(mapa['esp32.temp_c'] ?? mapa['esp32.temp']);
  const temp_c = tempBruta !== null ? tempBruta : TEMP_PADRAO_C;
  const temperatura = temp_c;

  const umidBruta = normalizarNumero(mapa['esp32.umid_pct'] ?? mapa['esp32.umid']);
  const umid_pct = umidBruta !== null ? umidBruta : UMID_PADRAO_PCT;
  const umidade = umid_pct;

  const taxaTempAlertaNum = normalizarNumero(mapa['esp32.taxa_temp_alerta']);
  const taxa_temp_alerta = taxaTempAlertaNum !== null ? taxaTempAlertaNum : 0;

  const criticoTempFallback = temp_c >= LIMIAR_TEMP_CRITICO_C ? 1 : 0;
  const critico_temp = normalizarBinario(mapa['esp32.critico_temp'], criticoTempFallback);

  const alertaTempFallback = critico_temp === 1 || temp_c >= LIMIAR_TEMP_ALERTA_C ? 1 : 0;
  const alerta_temp = normalizarBinario(mapa['esp32.alerta_temp'], alertaTempFallback);

  const criticoUmidFallback =
    umid_pct <= LIMIAR_UMID_CRIT_MIN_PCT || umid_pct >= LIMIAR_UMID_CRIT_MAX_PCT ? 1 : 0;
  const critico_umid = normalizarBinario(mapa['esp32.critico_umid'], criticoUmidFallback);

  const alertaUmidFallback =
    critico_umid === 1 || umid_pct <= LIMIAR_UMID_MIN_PCT || umid_pct >= LIMIAR_UMID_MAX_PCT
      ? 1
      : 0;
  const alerta_umid = normalizarBinario(mapa['esp32.alerta_umid'], alertaUmidFallback);

  const distanciaBruta = normalizarNumero(mapa['esp32.dist_cm'] ?? mapa['esp32.distancia']);
  const dist_cm = distanciaBruta !== null ? distanciaBruta : 0;
  const distancia = dist_cm;

  const acessos = normalizarContador(mapa['esp32.acessos']);
  const invasoes = normalizarContador(mapa['esp32.invasoes']);
  const rearmes = normalizarContador(mapa['esp32.rearmes']);

  const energia = normalizarBinario(mapa['esp32.energia']);
  const agua = normalizarBinario(mapa['esp32.agua']);
  const porta = normalizarBinario(mapa['esp32.porta']);
  const luz = normalizarBinario(mapa['esp32.luz']);

  const online = true;
  const ativo = normalizarBooleano(mapa['esp32.ativo'], online);

  const estado = normalizarTexto(mapa['esp32.estado'], 'OK');
  const modo = normalizarTexto(mapa['esp32.modo'], 'AUTO');
  const ambienteNome = normalizarTexto(mapa['esp32.ambiente'], 'CPD');

  const tsItem = normalizarNumero(mapa['esp32.ts'] ?? mapa['esp32.timestamp']);
  const ts = tsItem !== null ? Math.floor(tsItem) : Date.now();

  const time_source = normalizarTexto(
    mapa['esp32.time_source'] ?? mapa['esp32.timeSource'],
    'local'
  );

  const nonce = resolverNonce(mapa['esp32.nonce']);

  return {
    hostname: normalizarTexto(hostname, 'esp32-cpd'),
    ambiente: {
      ambiente: ambienteNome,
      local: ambienteNome,
      nonce,
      ts,
      time_source,
      online,
      ativo,
      ip,
      estado,
      modo,
      energia,
      agua,
      porta,
      luz,
      alerta_temp,
      critico_temp,
      taxa_temp_alerta,
      alerta_umid,
      critico_umid,
      dist_cm,
      distancia,
      acessos,
      invasoes,
      rearmes,
      temp_c,
      temperatura,
      umid_pct,
      umidade,
    },
    servidores: [
      { id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 30 },
    ],
  };
}