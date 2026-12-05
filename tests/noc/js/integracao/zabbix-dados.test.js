/**
 * @fileoverview NOC 3D (ADR-012): cliente do Zabbix pelo plugin do Grafana,
 * conversão do estado do host e gerador simulado. Garante que nada é inventado.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';

import {
  CHAVES_ITENS,
  converterSnapshot,
  criarClienteZabbix,
  montarDadosOperacionais,
} from '../../../../grafana/noc/js/integracao/zabbix.js';
import { criarGeradorMock } from '../../../../grafana/noc/js/integracao/mock.js';

const AGORA = 1_800_000_000;
const item = (valor) => ({ valor: String(valor), clock: AGORA });
const problema = (nome, severidade, servico, chaves) => ({ nome, severidade, servico, chaves });

const SAUDAVEL = {
  itens: {
    'esp32.temp': item(24.1),
    'esp32.umid': item(40.2),
    'esp32.sensor_dht_ok': item(1),
    'esp32.porta': item(0),
    'esp32.estado': item('NORMAL'),
    'esp32.modo': item('ARMADO'),
    'esp32.heartbeat': item(3721),
  },
  problemas: [],
};

describe('converterSnapshot', () => {
  it('ignora itens que nunca receberam valor e extrai tag e chaves das triggers', () => {
    const snap = converterSnapshot(
      [
        { key_: 'esp32.temp', lastvalue: '24.1', lastclock: String(AGORA) },
        { key_: 'esp32.porta', lastvalue: '0', lastclock: '0' },
      ],
      [
        {
          description: 'Sem heartbeat há 2m',
          priority: '3',
          tags: [{ tag: 'servico', value: 'conectividade' }],
          items: [{ key_: 'esp32.heartbeat' }],
        },
      ]
    );
    expect(snap.itens).toEqual({ 'esp32.temp': { valor: '24.1', clock: AGORA } });
    expect(snap.problemas).toEqual([
      problema('Sem heartbeat há 2m', 3, 'conectividade', ['esp32.heartbeat']),
    ]);
  });
});

describe('montarDadosOperacionais', () => {
  it('rack saudável: valores do Zabbix, sem alertas', () => {
    const d = montarDadosOperacionais(SAUDAVEL, { hostname: 'esp32-rack-01' });
    expect(d.hostname).toBe('esp32-rack-01');
    expect(d.ambiente).toMatchObject({
      online: true, temperatura: 24.1, umidade: 40.2, porta: 0, invasoes: 0, estado: 'NORMAL',
    });
    expect(d.problemas).toEqual({ critico: false, aviso: false, lista: [] });
  });

  it('nunca inventa energia, água nem estado de servidor', () => {
    const d = montarDadosOperacionais(SAUDAVEL, { servidores: [{ nome: 'SRV-01' }] });
    expect(d.ambiente.energia).toBeNull();
    expect(d.ambiente.agua).toBeNull();
    expect(d.servidores).toEqual([{ id: 'srv-1', nome: 'SRV-01', estado: 'sem-dados', cpu: null }]);
  });

  it('Zabbix inacessível: offline e tudo desconhecido', () => {
    const d = montarDadosOperacionais(null);
    expect(d.ambiente).toMatchObject({ online: false, temperatura: null, umidade: null, porta: null });
  });

  it('host sem nenhum dado recebido: offline, sem temperatura padrão', () => {
    const d = montarDadosOperacionais({ itens: {}, problemas: [] });
    expect(d.ambiente.online).toBe(false);
    expect(d.ambiente.temperatura).toBeNull();
  });

  it('problema de conectividade (ESP32 mudo): offline e último clima descartado', () => {
    const d = montarDadosOperacionais({
      ...SAUDAVEL,
      problemas: [problema('Sem heartbeat há 2m', 3, 'conectividade', ['esp32.heartbeat'])],
    });
    expect(d.ambiente.online).toBe(false);
    expect(d.ambiente.temperatura).toBeNull();
    expect(d.problemas.lista).toEqual(['Sem heartbeat há 2m']);
  });

  it('/ambiente parado: online, mas sem temperatura (valor velho)', () => {
    const d = montarDadosOperacionais({
      ...SAUDAVEL,
      problemas: [
        problema('Sem leituras do /ambiente há 2m', 3, 'climatizacao', [
          'mqtt.get[cpd,"publico/rack_monitor_ABCD1234/ambiente"]',
        ]),
      ],
    });
    expect(d.ambiente.online).toBe(true);
    expect(d.ambiente.temperatura).toBeNull();
    expect(d.ambiente.umidade).toBeNull();
  });

  it('DHT22 inválido: sem temperatura', () => {
    const d = montarDadosOperacionais({
      ...SAUDAVEL,
      itens: { ...SAUDAVEL.itens, 'esp32.sensor_dht_ok': item(0) },
    });
    expect(d.ambiente.temperatura).toBeNull();
  });

  it('alertas vêm das triggers: severidade alta = crítico, aviso/média = aviso', () => {
    const critico = montarDadosOperacionais({
      ...SAUDAVEL,
      problemas: [problema('Temperatura crítica acima de 32°C', 4, 'climatizacao', ['esp32.temp'])],
    });
    expect(critico.problemas).toMatchObject({ critico: true, aviso: false });
    // A temperatura medida continua visível durante o alerta.
    expect(critico.ambiente.temperatura).toBe(24.1);

    const aviso = montarDadosOperacionais({
      ...SAUDAVEL,
      problemas: [problema('Porta do rack aberta há mais de 1m', 3, 'seguranca-fisica', ['esp32.porta'])],
    });
    expect(aviso.problemas).toMatchObject({ critico: false, aviso: true });
  });

  it('invasão = trigger sobre esp32.estado ativa', () => {
    const d = montarDadosOperacionais({
      ...SAUDAVEL,
      problemas: [problema('Invasão ou emergência no rack', 4, 'seguranca-fisica', ['esp32.estado'])],
    });
    expect(d.ambiente.invasoes).toBe(1);
  });
});

describe('criarClienteZabbix', () => {
  afterEach(() => vi.unstubAllGlobals());

  function respostas(...corpos) {
    const fetchMock = vi.fn();
    for (const [status, corpo] of corpos) {
      fetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => corpo });
    }
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('fala com o plugin no formato {method, params} e monta o snapshot', async () => {
    const fetchMock = respostas(
      [200, { result: [{ hostid: '10684' }] }],
      [200, { result: [{ key_: 'esp32.temp', lastvalue: '24.1', lastclock: String(AGORA) }] }],
      [200, { result: [] }]
    );
    const cliente = criarClienteZabbix({ url: '/api/x', hostname: 'esp32-rack-01' });
    const snap = await cliente.obterSnapshot();

    expect(snap.itens['esp32.temp'].valor).toBe('24.1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/x');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('same-origin');
    expect(JSON.parse(init.body)).toEqual({
      jsonrpc: '2.0',
      method: 'host.get',
      params: { output: ['hostid'], filter: { host: ['esp32-rack-01'] } },
      id: 1,
    });
    const trig = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(trig.params).toMatchObject({ filter: { value: 1 }, skipDependent: true });
  });

  it('host inexistente vira erro claro', async () => {
    respostas([200, { result: [] }]);
    const cliente = criarClienteZabbix({ url: '/api/x', hostname: 'esp32-cpd' });
    await expect(cliente.obterSnapshot()).rejects.toThrow("Host 'esp32-cpd' não encontrado");
  });

  it('erro do Zabbix e HTTP viram Error com o motivo', async () => {
    respostas([200, { error: { message: 'Invalid params.', data: 'Not authorized.' } }], [403, { message: 'Permission denied' }]);
    const cliente = criarClienteZabbix({ url: '/api/x', hostname: 'h' });
    await expect(cliente.chamar('host.get')).rejects.toThrow('host.get: Invalid params. Not authorized.');
    await expect(cliente.chamar('host.get')).rejects.toThrow('HTTP 403 em host.get: Permission denied');
  });
});

describe('criarGeradorMock', () => {
  it('varia temperatura e porta e só usa chaves do contrato', () => {
    const gerador = criarGeradorMock();
    const leituras = Array.from({ length: 14 }, () => montarDadosOperacionais(gerador.proximoCiclo()));
    expect(new Set(leituras.map((d) => d.ambiente.temperatura)).size).toBeGreaterThan(1);
    expect(new Set(leituras.map((d) => d.ambiente.porta))).toEqual(new Set([0, 1]));
    expect(leituras.every((d) => d.ambiente.online)).toBe(true);
    for (const chave of Object.keys(gerador.proximoCiclo().itens)) {
      expect(CHAVES_ITENS).toContain(chave);
    }
  });
});
