/**
 * @fileoverview Gerador dinâmico de telemetria mock para o ESP32 do CPD.
 * Mantém estado entre ciclos e varia temperatura, umidade, abertura da porta
 * e contadores no formato de itens `{ key_, lastvalue }` esperado por `montarDadosOperacionais`.
 */

const TEMP_INICIAL_C = 23.0;
const PASSO_TEMP_C = 1.6;
const TEMP_MIN_C = 20.0;
const TEMP_MAX_C = 37.5;

const UMID_INICIAL_PCT = 48.0;
const PASSO_UMID_PCT = 4.5;
const UMID_MIN_PCT = 14.0;
const UMID_MAX_PCT = 88.0;

const LIMIAR_TEMP_ALERTA_C = 30;
const LIMIAR_TEMP_CRITICO_C = 35;
const LIMIAR_UMID_MIN_PCT = 25;
const LIMIAR_UMID_MAX_PCT = 75;
const LIMIAR_UMID_CRIT_MIN_PCT = 15;
const LIMIAR_UMID_CRIT_MAX_PCT = 85;

// A cada 6 ciclos, a porta permanece aberta por 2 ciclos consecutivos
const CICLOS_ENTRE_ABERTURA_PORTA = 6;

/**
 * Oscila um valor numérico entre `min` e `max` invertendo o sentido nas bordas.
 * @param {number} atual
 * @param {number} delta
 * @param {number} min
 * @param {number} max
 * @param {1 | -1} direcao
 * @returns {{ valor: number, direcao: 1 | -1 }}
 */
function oscilarValor(atual, delta, min, max, direcao) {
  let proximo = atual + delta * direcao;
  let novaDirecao = direcao;

  if (proximo >= max) {
    proximo = max;
    novaDirecao = -1;
  } else if (proximo <= min) {
    proximo = min;
    novaDirecao = 1;
  }

  return {
    valor: Number(proximo.toFixed(1)),
    direcao: novaDirecao,
  };
}

/**
 * Cria um gerador stateful de itens simulados do ESP32.
 * @param {{ hostname?: string, ip?: string, ambiente?: string }} [config]
 */
export function criarGeradorMock({
  hostname = 'esp32-cpd',
  ip = '192.168.1.50',
  ambiente = 'CPD',
} = {}) {
  const hostLimpo =
    typeof hostname === 'string' && hostname.trim() !== '' ? hostname.trim() : 'esp32-cpd';
  const ipLimpo =
    typeof ip === 'string' && ip.trim() !== '' ? ip.trim() : '192.168.1.50';
  const ambienteLimpo =
    typeof ambiente === 'string' && ambiente.trim() !== '' ? ambiente.trim() : 'CPD';

  let passo = 0;
  let nonce = 1;

  let tempC = TEMP_INICIAL_C;
  /** @type {1 | -1} */
  let direcaoTemp = 1;

  let umidPct = UMID_INICIAL_PCT;
  /** @type {1 | -1} */
  let direcaoUmid = 1;

  let acessos = 2;
  let invasoes = 0;
  let rearmes = 0;

  /**
   * Avança um ciclo e retorna os itens no formato `{ key_, lastvalue }`.
   * @returns {Array<{ key_: string, lastvalue: string | number | boolean }>}
   */
  function proximoCiclo() {
    passo += 1;
    nonce += 1;

    const jitterTemp = PASSO_TEMP_C * (0.75 + Math.random() * 0.5);
    const resTemp = oscilarValor(tempC, jitterTemp, TEMP_MIN_C, TEMP_MAX_C, direcaoTemp);
    tempC = resTemp.valor;
    direcaoTemp = resTemp.direcao;

    const jitterUmid = PASSO_UMID_PCT * (0.75 + Math.random() * 0.5);
    const resUmid = oscilarValor(umidPct, jitterUmid, UMID_MIN_PCT, UMID_MAX_PCT, direcaoUmid);
    umidPct = resUmid.valor;
    direcaoUmid = resUmid.direcao;

    const restoPorta = passo % CICLOS_ENTRE_ABERTURA_PORTA;
    const porta = restoPorta === 0 || restoPorta === 1 ? 1 : 0;

    if (restoPorta === 0) {
      acessos += 1;
      if (acessos % 3 === 0) {
        invasoes += 1;
        rearmes += 1;
      }
    }

    const criticoTemp = tempC >= LIMIAR_TEMP_CRITICO_C ? 1 : 0;
    const alertaTemp = criticoTemp === 1 || tempC >= LIMIAR_TEMP_ALERTA_C ? 1 : 0;

    const criticoUmid =
      umidPct <= LIMIAR_UMID_CRIT_MIN_PCT || umidPct >= LIMIAR_UMID_CRIT_MAX_PCT ? 1 : 0;
    const alertaUmid =
      criticoUmid === 1 || umidPct <= LIMIAR_UMID_MIN_PCT || umidPct >= LIMIAR_UMID_MAX_PCT
        ? 1
        : 0;

    let estado = 'OK';
    if (invasoes > 0 && porta === 1) estado = 'INVASAO';
    else if (criticoTemp === 1) estado = 'CRITICO_TEMP';
    else if (criticoUmid === 1) estado = 'CRITICO_UMID';
    else if (alertaTemp === 1) estado = 'ALERTA_TEMP';
    else if (alertaUmid === 1) estado = 'ALERTA_UMID';
    else if (porta === 1) estado = 'PORTA_ABERTA';

    const distCm = porta === 1 ? 35 : 125;
    const taxaTempAlerta = Number((tempC - TEMP_INICIAL_C).toFixed(1));

    return [
      { key_: 'esp32.ambiente', lastvalue: ambienteLimpo },
      { key_: 'esp32.ip', lastvalue: ipLimpo },
      { key_: 'esp32.ativo', lastvalue: true },
      { key_: 'esp32.estado', lastvalue: estado },
      { key_: 'esp32.modo', lastvalue: 'AUTO' },
      { key_: 'esp32.temp_c', lastvalue: tempC },
      { key_: 'esp32.temp', lastvalue: tempC },
      { key_: 'esp32.umid_pct', lastvalue: umidPct },
      { key_: 'esp32.umid', lastvalue: umidPct },
      { key_: 'esp32.porta', lastvalue: porta },
      { key_: 'esp32.alerta_temp', lastvalue: alertaTemp },
      { key_: 'esp32.critico_temp', lastvalue: criticoTemp },
      { key_: 'esp32.taxa_temp_alerta', lastvalue: taxaTempAlerta },
      { key_: 'esp32.alerta_umid', lastvalue: alertaUmid },
      { key_: 'esp32.critico_umid', lastvalue: criticoUmid },
      { key_: 'esp32.dist_cm', lastvalue: distCm },
      { key_: 'esp32.distancia', lastvalue: distCm },
      { key_: 'esp32.acessos', lastvalue: acessos },
      { key_: 'esp32.invasoes', lastvalue: invasoes },
      { key_: 'esp32.rearmes', lastvalue: rearmes },
      { key_: 'esp32.energia', lastvalue: 1 },
      { key_: 'esp32.agua', lastvalue: 0 },
      { key_: 'esp32.luz', lastvalue: 1 },
      { key_: 'esp32.ts', lastvalue: Date.now() },
      { key_: 'esp32.time_source', lastvalue: 'mock-dinamico' },
      { key_: 'esp32.nonce', lastvalue: nonce },
    ];
  }

  /**
   * Restaura o estado inicial do gerador mock.
   */
  function resetar() {
    passo = 0;
    nonce = 0;
    tempC = TEMP_INICIAL_C;
    direcaoTemp = 1;
    umidPct = UMID_INICIAL_PCT;
    direcaoUmid = 1;
    acessos = 2;
    invasoes = 0;
    rearmes = 0;
  }

  return {
    hostname: hostLimpo,
    proximoCiclo,
    resetar,
  };
}