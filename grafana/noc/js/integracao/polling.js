/**
 * @fileoverview Loop de leitura de telemetria do NOC 3D com suporte a modo
 * mock explícito ou fallback automático quando o Zabbix falha ou nega acesso,
 * mantendo o badge sincronizado entre MOCK e ONLINE.
 */

import { criarGeradorMock } from './mock.js';
import { montarDadosOperacionais } from './zabbix.js';
import { statusMock, statusOnline } from './status.js';

const INTERVALO_PADRAO_MS = 3000;
const INTERVALO_MINIMO_MS = 250;

/**
 * Extrai temperatura e estado da porta de um payload normalizado para o badge.
 * @param {Record<string, any>} payload
 * @returns {{ temp: number | string | undefined, porta: number | boolean | undefined }}
 */
function extrairResumoBadge(payload) {
  const amb = payload?.ambiente ?? {};
  return {
    temp: amb.temp_c ?? amb.temperatura,
    porta: amb.porta,
  };
}

/**
 * Cria um controlador de polling com fallback automático para o gerador mock.
 * @param {{
 *   cliente: { obterItens: () => Promise<Array<{ key_: string, lastvalue: unknown }>> },
 *   hostname: string,
 *   intervaloMs?: number,
 *   forcarMock?: boolean,
 *   geradorMock?: ReturnType<typeof criarGeradorMock>,
 *   aoReceber?: (dados: Record<string, unknown>) => void,
 *   aoErro?: (erro: unknown, falhasConsecutivas: number) => void,
 * }} opcoes
 */
export function criarPolling({
  cliente,
  hostname,
  intervaloMs = INTERVALO_PADRAO_MS,
  forcarMock = false,
  geradorMock = criarGeradorMock({ hostname }),
  aoReceber,
  aoErro,
}) {
  if (!cliente || typeof cliente.obterItens !== 'function') {
    throw new TypeError('criarPolling: cliente com obterItens() é obrigatório');
  }

  const intervaloValido =
    typeof intervaloMs === 'number' &&
    Number.isFinite(intervaloMs) &&
    intervaloMs >= INTERVALO_MINIMO_MS
      ? intervaloMs
      : INTERVALO_PADRAO_MS;

  let timerId = null;
  let ativo = false;
  let executandoCiclo = false;
  let falhas = 0;
  let usandoMock = Boolean(forcarMock);
  let mockAvisadoNoCicloAtual = false;

  /**
   * Executa um tick do gerador mock, normaliza, atualiza o badge MOCK e notifica `aoReceber`.
   * @returns {Record<string, unknown>}
   */
  function processarCicloMock() {
    const itensMock = geradorMock.proximoCiclo();
    const base = montarDadosOperacionais(itensMock, { hostname });
    const payloadMock = {
      ...base,
      _mock: true,
    };

    const { temp, porta } = extrairResumoBadge(payloadMock);
    statusMock(temp, porta);

    if (typeof aoReceber === 'function') {
      aoReceber(payloadMock);
    }

    return payloadMock;
  }

  /**
   * Normaliza os itens recebidos do Zabbix real, atualiza o badge ONLINE e notifica `aoReceber`.
   * @param {Array<{ key_: string, lastvalue: unknown }>} itens
   * @returns {Record<string, unknown>}
   */
  function processarCicloReal(itens) {
    const base = montarDadosOperacionais(itens, { hostname });
    const payloadReal = {
      ...base,
      _mock: false,
    };

    const { temp, porta } = extrairResumoBadge(payloadReal);
    statusOnline(temp, porta);

    if (typeof aoReceber === 'function') {
      aoReceber(payloadReal);
    }

    return payloadReal;
  }

  /**
   * Executa um ciclo único de leitura (Zabbix real ou mock).
   * @returns {Promise<Record<string, unknown> | null>}
   */
  async function executarAgora() {
    if (executandoCiclo) {
      return null;
    }

    executandoCiclo = true;
    try {
      if (usandoMock) {
        return processarCicloMock();
      }

      const itens = await cliente.obterItens();
      falhas = 0;
      mockAvisadoNoCicloAtual = false;

      return processarCicloReal(itens);
    } catch (erro) {
      falhas += 1;
      usandoMock = true;

      if (!mockAvisadoNoCicloAtual) {
        const motivo = erro instanceof Error ? erro.message : String(erro);
        console.warn(
          `[NOC 3D] Zabbix indisponível (${motivo}); ativando modo mock.`
        );
        mockAvisadoNoCicloAtual = true;
      }

      if (typeof aoErro === 'function') {
        aoErro(erro, falhas);
      }

      return processarCicloMock();
    } finally {
      executandoCiclo = false;
    }
  }

  /**
   * Inicia o loop periódico de polling.
   * @param {{ imediato?: boolean }} [opcoes]
   */
  function iniciar({ imediato = true } = {}) {
    if (ativo) return;
    ativo = true;

    if (imediato) {
      void executarAgora();
    }

    timerId = setInterval(() => {
      if (!ativo) return;
      void executarAgora();
    }, intervaloValido);
  }

  /**
   * Interrompe o loop periódico de polling.
   */
  function parar() {
    ativo = false;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  /**
   * Alterna ou define explicitamente o uso do modo mock.
   * @param {boolean} [habilitarMock]
   * @returns {boolean}
   */
  function alternarMock(habilitarMock) {
    usandoMock = typeof habilitarMock === 'boolean' ? habilitarMock : !usandoMock;
    if (!usandoMock) {
      falhas = 0;
      mockAvisadoNoCicloAtual = false;
    }
    return usandoMock;
  }

  return {
    get ativo() {
      return ativo;
    },
    get usandoMock() {
      return usandoMock;
    },
    get falhas() {
      return falhas;
    },
    iniciar,
    parar,
    executarAgora,
    alternarMock,
  };
}