/**
 * @fileoverview NOC 3D (ADR-012): loop de leitura e badge de status. Falha do
 * Zabbix nunca vira dado simulado; simulado só quando pedido.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import { criarPolling } from '../../../../grafana/noc/js/integracao/polling.js';
import { criarGeradorMock } from '../../../../grafana/noc/js/integracao/mock.js';
import {
  vincularBadge,
  statusConectando,
  obterEstadoStatus,
  ESTADO,
} from '../../../../grafana/noc/js/integracao/status.js';

const AGORA = 1_800_000_000;
const SAUDAVEL = {
  itens: {
    'esp32.temp': { valor: '24.1', clock: AGORA },
    'esp32.porta': { valor: '1', clock: AGORA },
  },
  problemas: [],
};

describe('criarPolling', () => {
  let badge;

  beforeEach(() => {
    document.body.innerHTML = '<span id="noc-badge" class="badge"></span>';
    badge = document.getElementById('noc-badge');
    vincularBadge(badge);
    statusConectando();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('dados reais: badge ONLINE com temperatura e porta', async () => {
    const polling = criarPolling({ cliente: { obterSnapshot: async () => SAUDAVEL }, hostname: 'h' });
    const dados = await polling.executarAgora();
    expect(dados._mock).toBe(false);
    expect(obterEstadoStatus()).toBe(ESTADO.ONLINE);
    expect(badge.textContent).toBe('Zabbix | 24.1°C | porta aberta');
  });

  it('falha do Zabbix: cena sem dados, badge de erro, nunca mock; recupera sozinho', async () => {
    const obterSnapshot = vi
      .fn()
      .mockRejectedValueOnce(new Error('HTTP 502 em host.get'))
      .mockRejectedValueOnce(new Error('HTTP 502 em host.get'))
      .mockResolvedValue(SAUDAVEL);
    const recebidos = [];
    const polling = criarPolling({ cliente: { obterSnapshot }, hostname: 'h', aoReceber: (d) => recebidos.push(d) });

    const falha = await polling.executarAgora();
    expect(falha._mock).toBe(false);
    expect(falha.ambiente).toMatchObject({ online: false, temperatura: null });
    expect(polling.usandoMock).toBe(false);
    expect(obterEstadoStatus()).toBe(ESTADO.ERRO);

    await polling.executarAgora();
    expect(badge.textContent).toBe('Zabbix indisponível (2× seguidas): HTTP 502 em host.get');
    expect(badge.classList.contains('mock')).toBe(false);

    const ok = await polling.executarAgora();
    expect(ok.ambiente.online).toBe(true);
    expect(polling.falhas).toBe(0);
    expect(obterEstadoStatus()).toBe(ESTADO.ONLINE);
    expect(recebidos).toHaveLength(3);
  });

  it('rack sem telemetria: badge diz o motivo das triggers', async () => {
    const snapshot = {
      ...SAUDAVEL,
      problemas: [{ nome: 'Sem heartbeat há 2m', severidade: 3, servico: 'conectividade', chaves: [] }],
    };
    const polling = criarPolling({ cliente: { obterSnapshot: async () => snapshot }, hostname: 'h' });
    const dados = await polling.executarAgora();
    expect(dados.ambiente.online).toBe(false);
    expect(obterEstadoStatus()).toBe(ESTADO.SEM_TELEMETRIA);
    expect(badge.textContent).toBe('Zabbix | rack sem telemetria: Sem heartbeat há 2m');
  });

  it('forcarMock: usa o simulado sem chamar o Zabbix e avisa no badge', async () => {
    const obterSnapshot = vi.fn();
    const polling = criarPolling({
      cliente: { obterSnapshot },
      hostname: 'h',
      forcarMock: true,
      geradorMock: criarGeradorMock(),
    });
    const dados = await polling.executarAgora();
    expect(obterSnapshot).not.toHaveBeenCalled();
    expect(dados._mock).toBe(true);
    expect(obterEstadoStatus()).toBe(ESTADO.MOCK);
    expect(badge.textContent).toContain('SIMULADO (não é o rack real)');
  });

  it('forcarMock sem gerador é erro de configuração', () => {
    expect(() => criarPolling({ cliente: { obterSnapshot: vi.fn() }, hostname: 'h', forcarMock: true })).toThrow(
      'forcarMock exige geradorMock'
    );
  });

  it('iniciar/parar controlam o loop periódico', async () => {
    vi.useFakeTimers();
    const obterSnapshot = vi.fn().mockResolvedValue(SAUDAVEL);
    const polling = criarPolling({ cliente: { obterSnapshot }, hostname: 'h', intervaloMs: 1000 });
    polling.iniciar();
    await vi.advanceTimersByTimeAsync(2000);
    expect(obterSnapshot).toHaveBeenCalledTimes(3);
    polling.parar();
    await vi.advanceTimersByTimeAsync(3000);
    expect(obterSnapshot).toHaveBeenCalledTimes(3);
    expect(polling.ativo).toBe(false);
  });
});

describe('URL da API a partir da página (Grafana na raiz ou em subcaminho)', () => {
  it('calcula a raiz pelo caminho da página', async () => {
    const { urlGrafana } = await import('../../../../grafana/noc/js/integracao/zabbix.js');
    const api = 'api/datasources/uid/zabbix/resources/zabbix-api';
    expect(urlGrafana(api, '/public/grafana-custom/noc/noc3d.html')).toBe(`/${api}`);
    expect(urlGrafana(api, '/grafana/public/grafana-custom/noc/noc3d.html')).toBe(`/grafana/${api}`);
    expect(urlGrafana('/outro/endpoint', '/grafana/public/x.html')).toBe('/outro/endpoint');
  });
});
