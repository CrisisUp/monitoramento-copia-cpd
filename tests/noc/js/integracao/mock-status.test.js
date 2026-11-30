/**
 * @fileoverview Teste de integração para gerador mock dinâmico,
 * normalização operacional (zabbix.js) e badge de status (status.js).
 */
import { describe, it, expect, beforeEach } from 'vitest';

import { criarGeradorMock } from '../../../../grafana/noc/js/integracao/mock.js';
import { montarDadosOperacionais } from '../../../../grafana/noc/js/integracao/zabbix.js';
import {
  vincularBadge,
  statusConectando,
  statusOnline,
  statusMock,
  statusErro,
  obterEstadoStatus,
  ESTADO,
} from '../../../../grafana/noc/js/integracao/status.js';

describe('Integração NOC 3D — Mock dinâmico, normalização e badge de status', () => {
  let badge;

  beforeEach(() => {
    document.body.innerHTML = '<span id="noc-badge" class="badge"></span>';
    badge = document.getElementById('noc-badge');
    vincularBadge(badge);
    statusConectando();
  });

  it('deve variar temperatura, umidade e porta ao longo dos ciclos e normalizar os dados', () => {
    const gerador = criarGeradorMock({
      hostname: 'esp32-cpd',
      ip: '192.168.1.50',
      ambiente: 'CPD',
    });

    const leituras = [];
    for (let i = 0; i < 14; i += 1) {
      const itens = gerador.proximoCiclo();
      const dados = montarDadosOperacionais(itens, { hostname: gerador.hostname });
      leituras.push(dados);

      expect(dados.hostname).toBe('esp32-cpd');
      expect(dados.ambiente.ambiente).toBe('CPD');
      expect(dados.ambiente.ip).toBe('192.168.1.50');
      expect(typeof dados.ambiente.temp_c).toBe('number');
      expect(typeof dados.ambiente.umid_pct).toBe('number');
      expect([0, 1]).toContain(dados.ambiente.porta);
      expect([0, 1]).toContain(dados.ambiente.alerta_temp);
      expect([0, 1]).toContain(dados.ambiente.critico_temp);
      expect([0, 1]).toContain(dados.ambiente.alerta_umid);
      expect([0, 1]).toContain(dados.ambiente.critico_umid);
      expect(typeof dados.ambiente.nonce).toMatch(/number|string/);
      expect(typeof dados.ambiente.ts).toBe('number');
      expect(typeof dados.ambiente.time_source).toBe('string');
      expect(typeof dados.ambiente.dist_cm).toBe('number');
      expect(typeof dados.ambiente.acessos).toBe('number');
      expect(typeof dados.ambiente.rearmes).toBe('number');
    }

    const tempsUnicas = new Set(leituras.map((d) => d.ambiente.temp_c));
    const umidsUnicas = new Set(leituras.map((d) => d.ambiente.umid_pct));
    const estadosPorta = new Set(leituras.map((d) => d.ambiente.porta));

    expect(tempsUnicas.size).toBeGreaterThan(1);
    expect(umidsUnicas.size).toBeGreaterThan(1);
    expect(estadosPorta.has(0) && estadosPorta.has(1)).toBe(true);
  });

  it('deve atualizar o badge corretamente nos estados CONECTANDO, MOCK, ONLINE e ERRO', () => {
    expect(obterEstadoStatus()).toBe(ESTADO.CONECTANDO);
    expect(badge.textContent).toContain('Conectando');
    expect(badge.classList.contains('mock')).toBe(false);
    expect(badge.classList.contains('erro')).toBe(false);

    const gerador = criarGeradorMock();
    const dadosMock = montarDadosOperacionais(gerador.proximoCiclo(), {
      hostname: gerador.hostname,
    });

    statusMock(dadosMock.ambiente.temp_c, dadosMock.ambiente.porta);
    expect(obterEstadoStatus()).toBe(ESTADO.MOCK);
    expect(badge.textContent).toContain('MOCK');
    expect(badge.textContent).toContain('°C');
    expect(badge.classList.contains('mock')).toBe(true);
    expect(badge.classList.contains('erro')).toBe(false);

    statusOnline(24.2, 1);
    expect(obterEstadoStatus()).toBe(ESTADO.ONLINE);
    expect(badge.textContent).toBe('Zabbix | 24.2°C | porta aberta');
    expect(badge.classList.contains('mock')).toBe(false);
    expect(badge.classList.contains('erro')).toBe(false);

    statusErro('Not authorized.', 2);
    expect(obterEstadoStatus()).toBe(ESTADO.ERRO);
    expect(badge.textContent).toBe('Erro (2): Not authorized.');
    expect(badge.classList.contains('erro')).toBe(true);
    expect(badge.classList.contains('mock')).toBe(false);
  });
});
