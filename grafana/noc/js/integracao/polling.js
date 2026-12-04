/**
 * @fileoverview Loop de leitura do NOC 3D (ADR-012).
 *
 * - Modo real: lê o snapshot do Zabbix a cada intervalo. Se o Zabbix falha, a
 *   cena vai para "sem dados" (nada de último estado congelado) e o badge diz
 *   "Zabbix indisponível"; o loop segue tentando e volta sozinho.
 * - Modo simulado: só com `forcarMock` (`?mock=1`), com badge próprio. Nunca é
 *   ativado automaticamente.
 */

import { montarDadosOperacionais } from './zabbix.js';
import { statusMock, statusOnline, statusSemTelemetria, statusErro } from './status.js';

const INTERVALO_PADRAO_MS = 3000;
const INTERVALO_MINIMO_MS = 250;

/**
 * @param {{
 *   cliente: { obterSnapshot: () => Promise<import('./zabbix.js').Snapshot> },
 *   hostname: string,
 *   servidores?: Array<{ id?: string, nome?: string }>,
 *   intervaloMs?: number,
 *   forcarMock?: boolean,
 *   geradorMock?: { proximoCiclo: () => import('./zabbix.js').Snapshot },
 *   aoReceber?: (dados: Record<string, unknown>) => void,
 *   aoErro?: (erro: unknown, falhasConsecutivas: number) => void,
 * }} opcoes
 */
export function criarPolling({
  cliente,
  hostname,
  servidores = [],
  intervaloMs = INTERVALO_PADRAO_MS,
  forcarMock = false,
  geradorMock = null,
  aoReceber,
  aoErro,
}) {
  if (!cliente || typeof cliente.obterSnapshot !== 'function') {
    throw new TypeError('criarPolling: cliente com obterSnapshot() é obrigatório');
  }
  if (forcarMock && (!geradorMock || typeof geradorMock.proximoCiclo !== 'function')) {
    throw new TypeError('criarPolling: forcarMock exige geradorMock');
  }

  const intervalo =
    Number.isFinite(intervaloMs) && intervaloMs >= INTERVALO_MINIMO_MS ? intervaloMs : INTERVALO_PADRAO_MS;
  const usandoMock = Boolean(forcarMock);

  let timerId = null;
  let ativo = false;
  let executando = false;
  let falhas = 0;

  function entregar(snapshot, extra) {
    const dados = { ...montarDadosOperacionais(snapshot, { hostname, servidores }), ...extra };
    aoReceber?.(dados);
    return dados;
  }

  async function executarAgora() {
    if (executando) return null;
    executando = true;
    try {
      if (usandoMock) {
        const dados = entregar(geradorMock.proximoCiclo(), { _mock: true });
        statusMock(dados.ambiente.temperatura, dados.ambiente.porta);
        return dados;
      }

      const snapshot = await cliente.obterSnapshot();
      if (falhas > 0) console.info('[NOC 3D] Zabbix respondeu de novo.');
      falhas = 0;
      const dados = entregar(snapshot, { _mock: false });
      if (dados.ambiente.online) {
        statusOnline(dados.ambiente.temperatura, dados.ambiente.porta);
      } else {
        statusSemTelemetria(dados.problemas.lista);
      }
      return dados;
    } catch (erro) {
      falhas += 1;
      const motivo = erro instanceof Error ? erro.message : String(erro);
      if (falhas === 1) console.warn(`[NOC 3D] Zabbix indisponível: ${motivo}`);
      statusErro(motivo, falhas);
      aoErro?.(erro, falhas);
      // Sem Zabbix não se sabe o estado do rack: a cena mostra "sem dados".
      return entregar(null, { _mock: false, _erro: motivo });
    } finally {
      executando = false;
    }
  }

  function iniciar({ imediato = true } = {}) {
    if (ativo) return;
    ativo = true;
    if (imediato) void executarAgora();
    timerId = setInterval(() => {
      if (ativo) void executarAgora();
    }, intervalo);
  }

  function parar() {
    ativo = false;
    if (timerId !== null) {
      clearInterval(timerId);
      timerId = null;
    }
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
  };
}
