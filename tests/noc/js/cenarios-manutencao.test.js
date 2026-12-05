import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const raiz = process.cwd();
const caminhoJson = resolve(raiz, 'grafana/noc/config/cenarios.manutencao.json');
const caminhoConstantes = resolve(raiz, 'grafana/noc/js/constantes.js');
const caminhoCena = resolve(raiz, 'grafana/noc/js/cena.js');

const cenariosJson = JSON.parse(readFileSync(caminhoJson, 'utf-8'));
const codigoConstantes = readFileSync(caminhoConstantes, 'utf-8');
const codigoCena = readFileSync(caminhoCena, 'utf-8');

const ESTADOS_SERVIDOR_VALIDOS = new Set(['ok', 'atencao', 'alerta']);
const SERVIDORES_ESPERADOS = ['SRV-01', 'SRV-02', 'SRV-03'];

function normalizarIdentificador(valor) {
  return String(valor ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function usuarioEAdmin(usuario) {
  const papel = String(usuario?.role ?? usuario?.perfil ?? usuario?.tipo ?? '')
    .trim()
    .toLowerCase();
  return Boolean(usuario?.isAdmin || papel === 'admin' || papel === 'administrador');
}

function resolverAberturaPortaRack({ usuario, solicitarAbertura = false }) {
  if (!solicitarAbertura) {
    return {
      permitido: true,
      portaAberta: false,
      divergenciaPermissao: false,
      mensagem: null,
    };
  }

  if (!usuarioEAdmin(usuario)) {
    return {
      permitido: false,
      portaAberta: false,
      divergenciaPermissao: true,
      mensagem: 'Divergência de permissão: somente usuário admin pode abrir a porta do rack.',
    };
  }

  return {
    permitido: true,
    portaAberta: true,
    divergenciaPermissao: false,
    mensagem: 'Abertura da porta do rack autorizada para perfil admin.',
  };
}

function classificarCenarioPorTema(chave, cfg = {}) {
  const texto = `${chave} ${cfg.descricao ?? ''}`.toLowerCase();
  const amb = cfg.ambiente ?? {};

  if (
    texto.includes('rede') ||
    texto.includes('redundancia') ||
    texto.includes('redundância') ||
    texto.includes('link') ||
    texto.includes('uplink') ||
    texto.includes('failover') ||
    texto.includes('raid') ||
    texto.includes('disco') ||
    texto.includes('armazenamento') ||
    texto.includes('superaquecimento') ||
    texto.includes('servidor_unico') ||
    texto.includes('unico servidor') ||
    texto.includes('único servidor') ||
    texto.includes('cooler') ||
    texto.includes('firmware') ||
    texto.includes('bios')
  ) {
    return 'rede_hardware';
  }

  if (
    texto.includes('tsunami') ||
    texto.includes('inundacao') ||
    texto.includes('inundação') ||
    texto.includes('agua') ||
    texto.includes('água') ||
    texto.includes('vazamento') ||
    texto.includes('infiltracao') ||
    texto.includes('infiltração') ||
    texto.includes('umidade') ||
    texto.includes('ar-condicionado') ||
    texto.includes('ar condicionado') ||
    texto.includes('climatizador') ||
    texto.includes('termica') ||
    texto.includes('térmica') ||
    texto.includes('temperatura') ||
    texto.includes('filtros') ||
    Number(amb.agua) > 0
  ) {
    return 'clima_hidrica';
  }

  if (
    texto.includes('ups') ||
    texto.includes('bateria') ||
    texto.includes('nobreak') ||
    texto.includes('energia') ||
    texto.includes('rfid') ||
    texto.includes('acesso') ||
    texto.includes('invas') ||
    texto.includes('porta') ||
    Number(amb.energia) === 0 ||
    Number(amb.invasoes) > 0
  ) {
    return 'energia_seguranca_fisica';
  }

  return 'preventiva_manutencao';
}

function montarTemasCenarios(catalogo) {
  const temas = {
    preventiva_manutencao: [],
    clima_hidrica: [],
    energia_seguranca_fisica: [],
    rede_hardware: [],
  };

  for (const [chave, cfg] of Object.entries(catalogo)) {
    const tema = classificarCenarioPorTema(chave, cfg);
    temas[tema].push(chave);
  }

  return temas;
}

const TEMAS_CENARIOS = montarTemasCenarios(cenariosJson);

describe('Catálogo, temas, divergência de acesso e paridade dos cenários do NOC 3D', () => {
  const chaves = Object.keys(cenariosJson);

  it('possui ao menos um cenário cadastrado com chaves não vazias', () => {
    expect(chaves.length).toBeGreaterThan(0);
    for (const chave of chaves) {
      expect(typeof chave).toBe('string');
      expect(chave.trim().length).toBeGreaterThan(0);
    }
  });

  it('replica todas as chaves de cenarios.manutencao.json em constantes.js e cena.js', () => {
    for (const chave of chaves) {
      expect(codigoConstantes).toContain(chave);
      expect(codigoCena).toContain(chave);
    }
  });

  it('agrupa exatamente os cenários do JSON por tema sem duplicação ou omissão', () => {
    const todasAgrupadas = Object.values(TEMAS_CENARIOS).flat();
    const unicas = new Set(todasAgrupadas);

    expect(todasAgrupadas.length).toBe(chaves.length);
    expect(unicas.size).toBe(chaves.length);

    for (const chave of chaves) {
      expect(unicas.has(chave), `Cenário ausente em TEMAS_CENARIOS: ${chave}`).toBe(true);
    }
  });

  it('valida estrutura, ambiente e servidores (SRV-01..SRV-03) em cada cenário', () => {
    for (const [, cfg] of Object.entries(cenariosJson)) {
      expect(typeof cfg.descricao).toBe('string');
      expect(cfg.descricao.trim().length).toBeGreaterThan(5);
      expect(typeof cfg.abrirPortaRack).toBe('boolean');
      expect(typeof cfg.silenciarGiroflex).toBe('boolean');

      expect(cfg.ambiente).toBeDefined();
      expect(typeof cfg.ambiente.online).toBe('boolean');
      expect(typeof cfg.ambiente.temperatura).toBe('number');
      expect(Number.isFinite(cfg.ambiente.temperatura)).toBe(true);
      expect(typeof cfg.ambiente.umidade).toBe('number');
      expect(Number.isFinite(cfg.ambiente.umidade)).toBe(true);
      expect(typeof cfg.ambiente.invasoes).toBe('number');
      expect(cfg.ambiente.invasoes).toBeGreaterThanOrEqual(0);

      expect(Array.isArray(cfg.servidores)).toBe(true);
      const identificadoresPresentes = new Set(
        cfg.servidores.flatMap((s) => [normalizarIdentificador(s.id), normalizarIdentificador(s.nome)])
      );

      for (const srvEsperado of SERVIDORES_ESPERADOS) {
        expect(identificadoresPresentes.has(normalizarIdentificador(srvEsperado))).toBe(true);
      }

      for (const srv of cfg.servidores) {
        expect(ESTADOS_SERVIDOR_VALIDOS.has(srv.estado)).toBe(true);
        expect(typeof srv.cpu).toBe('number');
        expect(srv.cpu).toBeGreaterThanOrEqual(0);
        expect(srv.cpu).toBeLessThanOrEqual(100);
      }
    }
  });

  it('valida o cenário tsunami_inundacao_cpd completo e a divergência de permissão na porta do rack', () => {
    expect('tsunami_inundacao_cpd' in cenariosJson).toBe(true);
    const tsunami = cenariosJson.tsunami_inundacao_cpd;

    expect(tsunami.abrirPortaRack).toBe(true);
    expect(tsunami.ambiente.online).toBe(true);
    expect(Number(tsunami.ambiente.agua)).toBeGreaterThan(0);
    expect(tsunami.ambiente.umidade).toBeGreaterThanOrEqual(80);
    expect(tsunami.ambiente.temperatura).toBeGreaterThanOrEqual(28);
    expect(tsunami.silenciarGiroflex).toBe(false);
    expect(classificarCenarioPorTema('tsunami_inundacao_cpd', tsunami)).toBe('clima_hidrica');

    const resultadoOperador = resolverAberturaPortaRack({
      usuario: { role: 'operador' },
      solicitarAbertura: tsunami.abrirPortaRack,
    });
    expect(resultadoOperador.permitido).toBe(false);
    expect(resultadoOperador.portaAberta).toBe(false);
    expect(resultadoOperador.divergenciaPermissao).toBe(true);

    const resultadoAdmin = resolverAberturaPortaRack({
      usuario: { role: 'admin' },
      solicitarAbertura: tsunami.abrirPortaRack,
    });
    expect(resultadoAdmin.permitido).toBe(true);
    expect(resultadoAdmin.portaAberta).toBe(true);
    expect(resultadoAdmin.divergenciaPermissao).toBe(false);
  });
});
