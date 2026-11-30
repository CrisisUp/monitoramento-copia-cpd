/**
 * @fileoverview Teste de integração para polling.js: fallback automático ao mock
 * após falha/negação do Zabbix, transição de badge MOCK/ONLINE e controle do loop.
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

describe('Integração NOC 3D — Polling e fallback automático para mock', () => {
  let badge;

  beforeEach(() => {
    document.body.innerHTML = '<span id="noc-badge" class="badge"></span>';
    badge = document.getElementById('noc-badge');
    vincularBadge(badge);
    statusConectando();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('deve ativar o modo mock automaticamente quando obterItens() falhar com Not authorized.', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const obterItens = vi
      .fn()
      .mockRejectedValue(new Error('host.get: Invalid params. — Not authorized.'));

    const recebidos = [];
    const erros = [];

    const polling = criarPolling({
      cliente: { obterItens },
      hostname: 'esp32-cpd',
      intervaloMs: 1000,
      geradorMock: criarGeradorMock({
        hostname: 'esp32-cpd',
        ip: '192.168.1.50',
        ambiente: 'CPD',
      }),
      aoReceber: (dados) => recebidos.push(dados),
      aoErro: (erro, falhasConsecutivas) => erros.push({ erro, falhasConsecutivas }),
    });

    const primeiroPayload = await polling.executarAgora();
    const segundoPayload = await polling.executarAgora();

    expect(obterItens).toHaveBeenCalledTimes(1);
    expect(polling.usandoMock).toBe(true);
    expect(polling.falhas).toBe(1);
    expect(erros).toHaveLength(1);
    expect(erros[0].erro.message).toContain('Not authorized.');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    expect(recebidos).toHaveLength(2);
    expect(primeiroPayload._mock).toBe(true);
    expect(segundoPayload._mock).toBe(true);
    expect(primeiroPayload.hostname).toBe('esp32-cpd');
    expect(segundoPayload.hostname).toBe('esp32-cpd');
    expect(primeiroPayload.ambiente.nonce).not.toBe(segundoPayload.ambiente.nonce);

    expect(obterEstadoStatus()).toBe(ESTADO.MOCK);
    expect(badge.classList.contains('mock')).toBe(true);
    expect(badge.textContent).toContain('MOCK');
  });

  it('deve iniciar direto em mock sem chamar obterItens() quando forcarMock for true', async () => {
    const obterItens = vi.fn().mockRejectedValue(new Error('não deveria ser chamado'));
    const recebidos = [];

    const polling = criarPolling({
      cliente: { obterItens },
      hostname: 'esp32-cpd',
      forcarMock: true,
      aoReceber: (dados) => recebidos.push(dados),
    });

    const payload = await polling.executarAgora();

    expect(obterItens).not.toHaveBeenCalled();
    expect(polling.usandoMock).toBe(true);
    expect(polling.falhas).toBe(0);
    expect(payload._mock).toBe(true);
    expect(recebidos).toHaveLength(1);
    expect(obterEstadoStatus()).toBe(ESTADO.MOCK);
  });

  it('deve executar ciclos periódicos com iniciar/parar e alternar de MOCK para ONLINE com alternarMock(false)', async () => {
    vi.useFakeTimers();

    const itensReal = [
      { key_: 'esp32.ambiente', lastvalue: 'CPD' },
      { key_: 'esp32.temp_c', lastvalue: 22.5 },
      { key_: 'esp32.umid_pct', lastvalue: 45.0 },
      { key_: 'esp32.porta', lastvalue: 0 },
    ];
    const obterItens = vi.fn().mockResolvedValue(itensReal);
    const recebidos = [];

    const polling = criarPolling({
      cliente: { obterItens },
      hostname: 'esp32-cpd',
      intervaloMs: 1000,
      forcarMock: true,
      aoReceber: (dados) => recebidos.push(dados),
    });

    polling.iniciar({ imediato: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(recebidos).toHaveLength(1);
    expect(recebidos[0]._mock).toBe(true);
    expect(obterEstadoStatus()).toBe(ESTADO.MOCK);

    await vi.advanceTimersByTimeAsync(1000);
    expect(recebidos).toHaveLength(2);
    expect(recebidos[1]._mock).toBe(true);

    polling.alternarMock(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(recebidos).toHaveLength(3);
    expect(recebidos[2]._mock).toBe(false);
    expect(recebidos[2].ambiente.temp_c).toBe(22.5);
    expect(obterEstadoStatus()).toBe(ESTADO.ONLINE);
    expect(badge.classList.contains('mock')).toBe(false);

    polling.parar();
    expect(polling.ativo).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(recebidos).toHaveLength(3);
  });
});
