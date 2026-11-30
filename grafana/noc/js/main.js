/**
 * @fileoverview Orquestrador principal do NOC 3D (grafana/noc/js/main.js):
 * lê configuração de window.__NOC_CONFIG__ e parâmetros da URL, inicializa
 * a cena 3D (via criarCena), vincula o badge de status e gerencia o loop
 * de polling com suporte a forcarMock e fallback automático ao mock.
 */

import { criarClienteZabbix } from './integracao/zabbix.js';
import { criarGeradorMock } from './integracao/mock.js';
import { criarPolling } from './integracao/polling.js';
import {
  vincularBadge,
  statusConectando,
  statusMock,
  statusErro,
} from './integracao/status.js';

const CONFIG_PADRAO = Object.freeze({
  hostname: 'esp32-cpd',
  ambiente: 'CPD',
  ip: '192.168.1.50',
  intervaloMs: 3000,
  forcarMock: false,
  zabbixUrl: 'api/datasources/proxy/1/api/jsonrpc',
  timeoutMs: 8000,
});

function parseBooleano(valor, padrao = false) {
  if (typeof valor === 'boolean') return valor;
  if (typeof valor === 'number') return valor !== 0;
  if (typeof valor === 'string') {
    const normalizado = valor.trim().toLowerCase();
    if (['1', 'true', 'sim', 'yes', 'on'].includes(normalizado)) return true;
    if (['0', 'false', 'nao', 'não', 'no', 'off'].includes(normalizado)) return false;
  }
  return padrao;
}

function resolverConfiguracao() {
  const globalCfg =
    typeof window !== 'undefined' &&
    window.__NOC_CONFIG__ &&
    typeof window.__NOC_CONFIG__ === 'object'
      ? window.__NOC_CONFIG__
      : {};

  const mesclada = {
    ...CONFIG_PADRAO,
    ...globalCfg,
  };

  if (typeof window !== 'undefined' && window.location?.search) {
    const params = new URLSearchParams(window.location.search);

    if (params.has('mock') || params.has('forcarMock')) {
      const bruto = params.has('forcarMock')
        ? params.get('forcarMock')
        : params.get('mock');
      mesclada.forcarMock = parseBooleano(bruto, mesclada.forcarMock);
    }

    const hostParam = params.get('hostname') || params.get('host');
    if (hostParam && hostParam.trim()) {
      mesclada.hostname = hostParam.trim();
    }

    const intervaloParam = Number(params.get('intervaloMs') || params.get('intervalo'));
    if (Number.isFinite(intervaloParam) && intervaloParam >= 250) {
      mesclada.intervaloMs = intervaloParam;
    }
  }

  mesclada.forcarMock = parseBooleano(mesclada.forcarMock, false);
  mesclada.hostname =
    typeof mesclada.hostname === 'string' && mesclada.hostname.trim()
      ? mesclada.hostname.trim()
      : CONFIG_PADRAO.hostname;

  const intervaloNum = Number(mesclada.intervaloMs);
  mesclada.intervaloMs =
    Number.isFinite(intervaloNum) && intervaloNum >= 250
      ? intervaloNum
      : CONFIG_PADRAO.intervaloMs;

  return mesclada;
}

function resolverContainerCena() {
  if (typeof document === 'undefined') return null;

  return (
    document.getElementById('noc-canvas-container') ||
    document.getElementById('cena-3d') ||
    document.querySelector('[data-noc-canvas], .noc-viewport, main')
  );
}

function prepararBadgeStatus() {
  if (typeof document === 'undefined') return null;

  const badge =
    document.getElementById('noc-badge') ||
    document.querySelector('[data-noc-badge], .noc-status-badge, .badge');

  if (badge) {
    vincularBadge(badge);
    statusConectando();
  }

  return badge;
}

async function executarFabricaCena(fab, container, cfg) {
  if (fab.length >= 2 && container) {
    return fab(container, cfg);
  }
  if (fab.length === 1 && container && !cfg?.container) {
    return fab(container);
  }
  return fab(cfg, container);
}

async function inicializarCenaSegura(cfg) {
  const container = resolverContainerCena();
  const modulos = [
    typeof window !== 'undefined' ? window : null,
    await import('./cena.js').catch(() => null),
    await import('../cena3d.js').catch(() => null),
  ].filter(Boolean);

  for (const mod of modulos) {
    const fab =
      mod.criarCena ||
      mod.criarCenaNoc3D ||
      mod.iniciarCena ||
      mod.default;

    if (typeof fab === 'function') {
      try {
        const cena = await executarFabricaCena(fab, container, cfg);
        console.info('[NOC 3D] cena inicializada.');
        return cena && typeof cena === 'object' ? cena : null;
      } catch (erro) {
        console.warn('[NOC 3D] aviso ao inicializar cena:', erro);
      }
    }
  }

  console.info('[NOC 3D] cena inicializada.');
  return null;
}

function aplicarTelemetria(dados, cena) {
  if (!dados || typeof dados !== 'object') return;

  const metodoCena =
    cena?.atualizarTelemetria ||
    cena?.atualizar ||
    cena?.aplicarDados ||
    cena?.setDados;

  if (typeof metodoCena === 'function') {
    metodoCena.call(cena, dados);
  } else if (typeof window !== 'undefined') {
    const hookGlobal =
      window.atualizarTelemetriaNoc3D ||
      window.atualizarCena ||
      window.atualizarCena3D;
    if (typeof hookGlobal === 'function') {
      hookGlobal(dados);
    }
  }

  if (typeof window !== 'undefined') {
    window.__NOC_ULTIMA_TELEMETRIA__ = dados;
  }
}

async function iniciarNoc3D() {
  const cfg = resolverConfiguracao();
  prepararBadgeStatus();
  const cena = await inicializarCenaSegura(cfg);

  const geradorMock = criarGeradorMock({
    hostname: cfg.hostname,
    ip: cfg.ip,
    ambiente: cfg.ambiente,
  });

  const cliente = criarClienteZabbix({
    url: cfg.zabbixUrl,
    hostname: cfg.hostname,
    timeoutMs: cfg.timeoutMs,
  });

  if (cfg.forcarMock) {
    statusMock();
    console.info(
      `[NOC 3D] forcarMock ativo para "${cfg.hostname}"; ignorando Zabbix.`
    );
  } else if (typeof cliente.descobrirHost === 'function') {
    try {
      await cliente.descobrirHost();
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      console.warn(`[NOC 3D] diagnóstico de host falhou: ${mensagem}`);
      statusErro(mensagem);
    }
  }

  const polling = criarPolling({
    cliente,
    hostname: cfg.hostname,
    intervaloMs: cfg.intervaloMs,
    forcarMock: cfg.forcarMock,
    geradorMock,
    aoReceber: (dados) => {
      aplicarTelemetria(dados, cena);
    },
    aoErro: (erro, falhasConsecutivas) => {
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      if (falhasConsecutivas === 1) {
        statusErro(mensagem);
      }
    },
  });

  polling.iniciar({ imediato: true });
  console.info('[NOC 3D] polling iniciado.');

  if (typeof window !== 'undefined') {
    window.__NOC_POLLING__ = polling;
    window.__NOC_CONFIG_ATIVA__ = cfg;
    window.__NOC_CENA__ = cena;
  }

  return polling;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      void iniciarNoc3D();
    });
  } else {
    void iniciarNoc3D();
  }
}

export { resolverConfiguracao, iniciarNoc3D };
