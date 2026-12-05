/**
 * @fileoverview Módulo de renderização 3D do NOC / CPD em Three.js.
 *
 * Responsabilidades principais:
 * - Construção da sala técnica (piso com grade, paredes, porta de acesso e batente).
 * - Construção do bastidor (rack) em azul noturno com porta de vidro temperado articulada,
 *   moldura metálica, puxador e dobradiça funcional.
 * - Renderização e sincronização de servidores em unidades de rack (U), com indicadores
 *   visuais baseados em estado operacional e carga de CPU.
 * - Renderização do UPS com visor Canvas 2D e LED de status, tomada de parede, cabo de
 *   alimentação e pulsos animados de energia.
 * - Renderização do climatizador/ar-condicionado, gotas em queda e poça expansível em caso
 *   de vazamento de água.
 * - Renderização do sensor ambiental com visor de temperatura/umidade, LED de sinalização,
 *   luz de emergência oscilante e giroflex giratório com cores semânticas.
 * - Gerenciamento do módulo de manutenção com cenários pré-definidos, overrides manuais,
 *   guarda de snapshot operacional, histórico de eventos e restauração segura.
 * - Gerenciamento do ciclo de vida WebGL, redimensionamento responsivo via ResizeObserver
 *   e descarte ordenado de geometrias, materiais, texturas e controles.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/**
 * Paleta semântica de cores para estados operacionais, alertas e fluidos.
 * @readonly
 */
const COR = Object.freeze({
  ok: 0x73bf69,
  atencao: 0xff9830,
  alerta: 0xf2495c,
  neutro: 0x6e7681,
  agua: 0x5ea8e6,
  info: 0x5794f2,
});

/**
 * Paleta cromática base da cena, estrutura em azul noturno, vidro e visores.
 * @readonly
 */
const PALETA = Object.freeze({
  fundo: 0x15181d,
  piso: 0x353a43,
  parede: 0x2b2f37,
  rack: 0x101c2e,
  rackLateral: 0x172840,
  frente: 0x203554,
  upsChassi: 0x132033,
  contorno: 0x080d14,
  metal: 0x8b93a0,
  batenteNormal: 0x3a3f47,
  vidroRack: 0x7cb8e8,
  visorFundo: '#0e1114',
  visorTextoNeutro: '#8b949e',
  visorTextoOk: '#9fd89a',
  visorTextoAlerta: '#ff9830',
  visorTextoSensor: '#d7dbe0',
});

/**
 * Dimensões geométricas, posições e limiares de telemetria do rack.
 * @readonly
 */
const RACK = Object.freeze({
  x: 0.35,
  z: -2.15,
  largura: 0.66,
  altura: 2.05,
  profundidade: 1.0,
  larguraEquipamento: 0.5,
  profundidadeEquipamento: 0.78,
  maxServidores: 10,
  unidadeInicialServidores: 37,
  passoUServidores: 2,
  alturaUServidores: 2,
  unidadeInicialUps: 1,
  alturaUUps: 3,
  cpuAlerta: 85,
  cpuAtencao: 70,
});

/**
 * Constantes físicas e geométricas de conversão de unidades e ângulos.
 * @readonly
 */
const UNIDADE_U = 0.0445;
const BASE_PRIMEIRO_U = 0.09;
const FRENTE_EQUIPAMENTO = RACK.z + RACK.profundidade / 2 - 0.05;
const ALTURA_VISTA_ORTHO = 6.4;
const ESCALA_POCA_OCULTA = 0.001;
const ANGULO_PORTA_ABERTA = 1.2;
const ANGULO_PORTA_VIDRO_ABERTA = -1.35;
const LIMITE_HISTORICO_MANUTENCAO = 30;

/**
 * Parâmetros de animação contínua para pulsos, climatização, iluminação e giroflex.
 * @readonly
 */
const ANIMACAO = Object.freeze({
  velocidadePulso: 0.45,
  velocidadeGota: 0.6,
  alturaInicialGota: 2.3,
  offsetZGota: 0.25,
  velocidadePortaSala: 3.0,
  velocidadePortaVidro: 3.2,
  velocidadePocaAtiva: 0.6,
  velocidadePocaRecuo: 2.0,
  fatorLuzPrincipalEmergencia: 0.35,
  fatorLuzCeuEmergencia: 0.4,
  velocidadeLuzPrincipal: 2.0,
  velocidadeLuzCeu: 2.0,
  velocidadeLuzEmergenciaApagar: 4.0,
  luzEmergenciaBase: 10,
  luzEmergenciaOscilacao: 8,
  velocidadeLuzEmergencia: 4,
  rotacaoGiroflexCritico: 5.0,
  rotacaoGiroflexAviso: 2.5,
  intensidadeGiroflexBase: 1.5,
  frequenciaGiroflexCritico: 10,
  frequenciaGiroflexAviso: 5,
  frequenciaPiscaSensor: 8,
  intensidadeSensorAlertaAlto: 1.8,
  intensidadeSensorAlertaBaixo: 0.2,
  intensidadeSensorNormal: 1.4,
});

/**
 * Configuração inicial da câmera ortográfica e do controle orbital.
 */
const VISTA_INICIAL = Object.freeze({
  alvo: new THREE.Vector3(-0.9, 0.85, -1.3),
  direcao: new THREE.Vector3(0.55, 0.72, 1).normalize(),
  distancia: 22,
  zoom: 1,
  minZoom: 0.6,
  maxZoom: 4,
  dampingFactor: 0.08,
  minPolarAngle: 0.2,
  maxPolarAngle: 1.4,
  minAzimuthAngle: -0.5,
  maxAzimuthAngle: 1.7,
});

/**
 * Catálogo de cenários pré-definidos para simulação de manutenção e contingência.
 * @readonly
 */
const CENARIOS_MANUTENCAO = Object.freeze({
  preventiva_porta: Object.freeze({
    descricao: 'Janela preventiva com porta aberta e servidor SRV-02 em manutenção',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 1,
      invasoes: 0,
      temperatura: 22.5,
      umidade: 47,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 25 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'atencao', cpu: 55 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 28 }),
    ]),
    silenciarGiroflex: false,
  }),
  isolamento_vazamento: Object.freeze({
    descricao: 'Contenção de umidade/vazamento próximo ao climatizador',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 1,
      porta: 0,
      invasoes: 0,
      temperatura: 25.8,
      umidade: 68,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 30 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'atencao', cpu: 72 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'alerta', cpu: 90 }),
    ]),
    silenciarGiroflex: false,
  }),
  teste_ups_bateria: Object.freeze({
    descricao: 'Teste de autonomia em bateria / simulação de queda de rede elétrica',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 24.0,
      umidade: 48,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'alerta', cpu: 86 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'atencao', cpu: 74 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 32 }),
    ]),
    silenciarGiroflex: false,
  }),
  verificacao_acesso: Object.freeze({
    descricao: 'Auditoria de sensor de acesso e contagem de invasões',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 1,
      temperatura: 22.0,
      umidade: 46,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'alerta', cpu: 40 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 29 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 27 }),
    ]),
    silenciarGiroflex: false,
  }),
  normalizacao_pos_manutencao: Object.freeze({
    descricao: 'Verificação final com porta fechada, energia estável e rack saudável',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 21.5,
      umidade: 45,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 22 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 26 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 24 }),
    ]),
    silenciarGiroflex: true,
  }),
  limpeza_filtros_termica: Object.freeze({
    descricao: 'Limpeza de filtros de poeira e dutos com elevação temporária de temperatura no corredor',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 27.6,
      umidade: 43,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'alerta', cpu: 64 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 31 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 26 }),
    ]),
    silenciarGiroflex: true,
  }),
  troca_fonte_nobreak: Object.freeze({
    descricao: 'Manutenção em banco de baterias/UPS e fonte redundante com simulação de falha em um barramento',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 0,
      porta: 1,
      invasoes: 0,
      temperatura: 23.4,
      umidade: 46,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 22 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'alerta', cpu: 45 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'atencao', cpu: 52 }),
    ]),
    silenciarGiroflex: true,
  }),
  teste_sensor_infiltracao: Object.freeze({
    descricao: 'Teste funcional de sensor de umidade e piso elevado na área do ar-condicionado de precisão',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 1,
      porta: 0,
      invasoes: 0,
      temperatura: 21.8,
      umidade: 58,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 19 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 21 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'atencao', cpu: 48 }),
    ]),
    silenciarGiroflex: false,
  }),
  auditoria_acesso_rfid: Object.freeze({
    descricao: 'Validação de fechadura magnética, leitor de acesso e trilha de abertura durante ronda técnica',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 1,
      invasoes: 1,
      temperatura: 22.9,
      umidade: 45,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 27 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 24 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 25 }),
    ]),
    silenciarGiroflex: true,
  }),
  atualizacao_firmware_host: Object.freeze({
    descricao: 'Atualização de firmware/BIOS e intervenção local em servidor com carga reduzida',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 1,
      invasoes: 0,
      temperatura: 23.1,
      umidade: 46,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'atencao', cpu: 8 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 39 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 30 }),
    ]),
    silenciarGiroflex: false,
  }),
  falha_ar_condicionado: Object.freeze({
    descricao: 'Simulação de falha no ar-condicionado com elevação crítica de temperatura',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 34.5,
      umidade: 68,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'Servidor Web', estado: 'atencao', cpu: 82 }),
      Object.freeze({ id: 'srv2', nome: 'Banco de Dados', estado: 'alerta', cpu: 94 }),
      Object.freeze({ id: 'srv3', nome: 'Monitoramento', estado: 'atencao', cpu: 79 }),
    ]),
    silenciarGiroflex: false,
  }),
  queda_energia_bateria: Object.freeze({
    descricao: 'Queda na rede elétrica com nobreak operando em modo bateria',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 24.8,
      umidade: 52,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'Servidor Web', estado: 'ok', cpu: 48 }),
      Object.freeze({ id: 'srv2', nome: 'Banco de Dados', estado: 'atencao', cpu: 74 }),
      Object.freeze({ id: 'srv3', nome: 'Monitoramento', estado: 'ok', cpu: 35 }),
    ]),
    silenciarGiroflex: false,
  }),
  alerta_invasao_fisica: Object.freeze({
    descricao: 'Abertura não autorizada da porta do rack com contador de invasão ativo',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 0,
      porta: 1,
      invasoes: 1,
      temperatura: 23.2,
      umidade: 49,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'Servidor Web', estado: 'ok', cpu: 42 }),
      Object.freeze({ id: 'srv2', nome: 'Banco de Dados', estado: 'ok', cpu: 39 }),
      Object.freeze({ id: 'srv3', nome: 'Monitoramento', estado: 'atencao', cpu: 68 }),
    ]),
    silenciarGiroflex: false,
  }),
  vazamento_critico_piso: Object.freeze({
    descricao: 'Infiltração ativa detectada pelo sensor de água sob o piso elevado',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 1,
      porta: 0,
      invasoes: 0,
      temperatura: 22.9,
      umidade: 78,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'Servidor Web', estado: 'alerta', cpu: 88 }),
      Object.freeze({ id: 'srv2', nome: 'Banco de Dados', estado: 'atencao', cpu: 71 }),
      Object.freeze({ id: 'srv3', nome: 'Monitoramento', estado: 'ok', cpu: 31 }),
    ]),
    silenciarGiroflex: false,
  }),
  vazamento_ar_condicionado: Object.freeze({
    descricao: 'Vazamento de água do ar-condicionado com elevação de umidade e risco térmico no CPD',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 1,
      porta: 0,
      invasoes: 0,
      temperatura: 29.4,
      umidade: 76,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'Servidor Web', estado: 'atencao', cpu: 78 }),
      Object.freeze({ id: 'srv2', nome: 'Banco de Dados', estado: 'alerta', cpu: 91 }),
      Object.freeze({ id: 'srv3', nome: 'Monitoramento', estado: 'atencao', cpu: 72 }),
    ]),
    silenciarGiroflex: false,
  }),
  perda_redundancia_rede: Object.freeze({
    descricao: 'Perda de link redundante de rede com failover ativo e saturação de fila no host de monitoramento',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 23.6,
      umidade: 46,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'atencao', cpu: 66 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'atencao', cpu: 71 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'alerta', cpu: 87 }),
    ]),
    silenciarGiroflex: false,
  }),
  falha_disco_raid: Object.freeze({
    descricao: 'Falha de unidade em arranjo RAID no servidor de armazenamento com reconstrução e alto I/O',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 24.4,
      umidade: 47,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'ok', cpu: 34 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'alerta', cpu: 91 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 29 }),
    ]),
    silenciarGiroflex: false,
  }),
  superaquecimento_servidor_unico: Object.freeze({
    descricao: 'Superaquecimento localizado em um único servidor (cooler/fluxo interno) com ambiente estável',
    abrirPortaRack: false,
    ambiente: Object.freeze({
      online: true,
      energia: 1,
      agua: 0,
      porta: 0,
      invasoes: 0,
      temperatura: 24.2,
      umidade: 46,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'alerta', cpu: 94 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'ok', cpu: 31 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'ok', cpu: 27 }),
    ]),
    silenciarGiroflex: false,
  }),
  tsunami_inundacao_cpd: Object.freeze({
    descricao: 'Inundação extrema (cenário tsunami) com água, alta umidade, sobrecarga térmica e verificação de permissão admin para porta do rack',
    abrirPortaRack: true,
    ambiente: Object.freeze({
      online: true,
      energia: 0,
      agua: 1,
      porta: 0,
      invasoes: 0,
      temperatura: 31.8,
      umidade: 92,
    }),
    servidores: Object.freeze([
      Object.freeze({ id: 'srv1', nome: 'SRV-01', estado: 'alerta', cpu: 96 }),
      Object.freeze({ id: 'srv2', nome: 'SRV-02', estado: 'alerta', cpu: 93 }),
      Object.freeze({ id: 'srv3', nome: 'SRV-03', estado: 'atencao', cpu: 82 }),
    ]),
    silenciarGiroflex: false,
  }),
});

/**
 * Cria um material PBR padrão (`MeshStandardMaterial`).
 * @param {number} cor - Cor hexadecimal RGB.
 * @param {THREE.MeshStandardMaterialParameters} [extra={}] - Propriedades adicionais.
 * @returns {THREE.MeshStandardMaterial}
 */
function criarMaterial(cor, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color: cor,
    roughness: 0.85,
    metalness: 0.05,
    ...extra,
  });
}

/**
 * Cria um material emissivo para LEDs e indicadores luminosos.
 * @param {number} cor - Cor hexadecimal RGB.
 * @param {number} [intensidade=1.6] - Intensidade emissiva.
 * @returns {THREE.MeshStandardMaterial}
 */
function criarMaterialLed(cor, intensidade = 1.6) {
  return criarMaterial(cor, {
    emissive: cor,
    emissiveIntensity: intensidade,
    roughness: 0.5,
  });
}

/**
 * Atualiza a cor difusa e, quando disponível, a cor emissiva de um material.
 * @param {THREE.Material | null | undefined} material
 * @param {number} cor
 */
function pintarMaterial(material, cor) {
  if (!material) return;
  material.color?.set?.(cor);
  if (material.emissive) {
    material.emissive.set(cor);
  }
}

/**
 * Realiza interpolação linear suavizada limitada ao intervalo [0, 1].
 * @param {number} atual
 * @param {number} alvo
 * @param {number} velocidade
 * @param {number} dt
 * @returns {number}
 */
function interpolarSuave(atual, alvo, velocidade, dt) {
  const passo = Math.min(1, Math.max(0, dt) * velocidade);
  return atual + (alvo - atual) * passo;
}

/**
 * Calcula a posição vertical (Y) do centro de um equipamento em unidades de rack (U).
 * @param {number} unidadeInicial
 * @param {number} alturaEmU
 * @returns {number}
 */
function calcularYDoU(unidadeInicial, alturaEmU) {
  return BASE_PRIMEIRO_U + (unidadeInicial - 1) * UNIDADE_U + (alturaEmU * UNIDADE_U) / 2;
}

/**
 * Normaliza qualquer entrada numérica finita; retorna `null` se inválida.
 * @param {unknown} valor
 * @returns {number | null}
 */
function normalizarNumero(valor) {
  if (typeof valor === 'number') {
    return Number.isFinite(valor) ? valor : null;
  }
  if (typeof valor === 'string' && valor.trim() !== '') {
    const parsed = Number(valor);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Converte valores heterogêneos (booleano, número, string) para flag binária `0` ou `1`.
 * @param {unknown} valor
 * @param {number | null} [padrao=null]
 * @returns {number | null}
 */
function normalizarFlagBinaria(valor, padrao = null) {
  if (valor === null || valor === undefined || valor === '') {
    return padrao;
  }
  if (typeof valor === 'boolean') {
    return valor ? 1 : 0;
  }
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return padrao;
    return valor !== 0 ? 1 : 0;
  }
  const texto = String(valor).trim().toLowerCase();
  if (['1', 'true', 'on', 'aberta', 'aberto', 'sim', 'yes', 'ativo'].includes(texto)) {
    return 1;
  }
  if (['0', 'false', 'off', 'fechada', 'fechado', 'nao', 'não', 'no', 'inativo'].includes(texto)) {
    return 0;
  }
  return padrao;
}

/**
 * Calcula a cor semântica de um servidor com base em `online`, `estado` e `cpu`.
 * @param {{ estado?: string, cpu?: number | string | null } | null | undefined} srv
 * @param {boolean} online
 * @returns {number}
 */
function corEstadoServidor(srv, online) {
  if (!online) return COR.neutro;

  const estado = String(srv?.estado || 'ok').toLowerCase().trim();
  const cpu = normalizarNumero(srv?.cpu);

  if (['alerta', 'critico', 'crítico', 'erro', 'falha', 'error'].includes(estado)) {
    return COR.alerta;
  }
  if (cpu !== null && cpu >= RACK.cpuAlerta) {
    return COR.alerta;
  }

  if (['atencao', 'atenção', 'aviso', 'warn', 'warning'].includes(estado)) {
    return COR.atencao;
  }
  if (cpu !== null && cpu >= RACK.cpuAtencao) {
    return COR.atencao;
  }

  // 'sem-dados': servidor não monitorado (ADR-012) — cinza, nunca verde.
  if (['offline', 'down', 'indisponivel', 'indisponível', 'sem-dados'].includes(estado)) {
    return COR.neutro;
  }

  return COR.ok;
}

/**
 * Normaliza e clona o payload de telemetria para evitar mutações acidentais.
 * @param {{ ambiente?: Record<string, unknown>, servidores?: Array<Record<string, unknown>> }} [dados={}]
 */
function mesclarDadosOperacionais(dados = {}) {
  const amb = dados && typeof dados.ambiente === 'object' && dados.ambiente !== null ? dados.ambiente : {};
  const energiaFlag = normalizarFlagBinaria(amb.energia, null);
  const aguaFlag = normalizarFlagBinaria(amb.agua, 0);
  const portaFlag = normalizarFlagBinaria(amb.porta, 0);
  const invasoesNum = normalizarNumero(amb.invasoes);
  const tempNum = normalizarNumero(amb.temperatura);
  const umidNum = normalizarNumero(amb.umidade);
  const problemas = dados?.problemas && typeof dados.problemas === 'object' ? dados.problemas : {};

  const servidoresRaw = Array.isArray(dados?.servidores) ? dados.servidores : [];
  const servidoresNormalizados = servidoresRaw.slice(0, RACK.maxServidores).map((srv, idx) => ({
    id: String(srv?.id ?? `srv-${idx + 1}`),
    nome: String(srv?.nome ?? `SRV-${String(idx + 1).padStart(2, '0')}`),
    estado: String(srv?.estado ?? 'ok'),
    cpu: normalizarNumero(srv?.cpu),
  }));

  return {
    ambiente: {
      online: Boolean(amb.online),
      energia: energiaFlag,
      agua: aguaFlag === 1 ? 1 : 0,
      porta: portaFlag === 1 ? 1 : 0,
      invasoes: invasoesNum !== null && invasoesNum > 0 ? Math.floor(invasoesNum) : 0,
      temperatura: tempNum,
      umidade: umidNum,
    },
    // Problemas ativos no Zabbix (causa raiz): os limiares são os do Zabbix.
    problemas: {
      critico: Boolean(problemas.critico),
      aviso: Boolean(problemas.aviso),
    },
    servidores: servidoresNormalizados,
  };
}

/**
 * Cria uma textura `THREE.CanvasTexture` desenhada por um callback em contexto 2D.
 * @param {number} largura
 * @param {number} altura
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} desenhar
 * @returns {THREE.CanvasTexture}
 */
function criarTexturaCanvas(largura, altura, desenhar) {
  const canvas = document.createElement('canvas');
  canvas.width = largura;
  canvas.height = altura;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    desenhar(ctx, largura, altura);
  }

  const textura = new THREE.CanvasTexture(canvas);
  textura.colorSpace = THREE.SRGBColorSpace;
  return textura;
}

/**
 * Limpa e redesenha uma `THREE.CanvasTexture` existente, marcando `needsUpdate = true`.
 * @param {THREE.CanvasTexture} textura
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} desenhar
 */
function redesenharTextura(textura, desenhar) {
  const canvas = textura?.image;
  const ctx = canvas?.getContext?.('2d');
  if (!canvas || !ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  desenhar(ctx, canvas.width, canvas.height);
  textura.needsUpdate = true;
}

/**
 * Instancia um visor digital de duas linhas com deduplicação por assinatura.
 * @param {number} largura
 * @param {number} altura
 */
function criarVisor(largura, altura) {
  const textura = criarTexturaCanvas(largura, altura, (ctx, w, h) => {
    ctx.fillStyle = PALETA.visorFundo;
    ctx.fillRect(0, 0, w, h);
  });

  let assinaturaAnterior = '';

  return {
    textura,
    /**
     * Escreve duas linhas de texto no visor caso o conteúdo tenha mudado.
     * @param {[unknown, unknown, string]} linhasECor
     * @param {boolean} [destaqueGrande=false]
     */
    escrever([linha1, linha2, cor], destaqueGrande = false) {
      const assinatura = `${linha1}|${linha2}|${cor}|${destaqueGrande}`;
      if (assinatura === assinaturaAnterior) return;
      assinaturaAnterior = assinatura;

      redesenharTextura(textura, (ctx, w, h) => {
        ctx.fillStyle = PALETA.visorFundo;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = cor;
        ctx.textBaseline = 'middle';

        const peso = destaqueGrande ? 'bold ' : '';
        const tamanhoPrincipal = Math.round(h * (destaqueGrande ? 0.42 : 0.32));
        const tamanhoSecundario = Math.round(h * (destaqueGrande ? 0.24 : 0.32));

        ctx.font = `${peso}${tamanhoPrincipal}px Consolas, monospace`;
        ctx.fillText(String(linha1 ?? ''), 10, h * (destaqueGrande ? 0.34 : 0.32));

        ctx.font = `${tamanhoSecundario}px Consolas, monospace`;
        ctx.fillText(String(linha2 ?? ''), 10, h * (destaqueGrande ? 0.76 : 0.72));
      });
    },
  };
}

/**
 * Construtor auxiliar de malhas cúbicas com suporte a sombras e contornos de arestas.
 * @param {THREE.Scene} cena
 * @param {THREE.LineBasicMaterial} materialContorno
 */
function criarConstrutorBlocos(cena, materialContorno) {
  function bloco(largura, altura, profundidade, material, x, y, z, pai = cena, comContorno = true) {
    const geometria = new THREE.BoxGeometry(largura, altura, profundidade);
    const mesh = new THREE.Mesh(geometria, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    if (comContorno) {
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometria), materialContorno));
    }

    pai.add(mesh);
    return mesh;
  }

  function pequeno(largura, altura, profundidade, material, x, y, z, pai = cena) {
    const mesh = bloco(largura, altura, profundidade, material, x, y, z, pai, false);
    mesh.castShadow = false;
    return mesh;
  }

  return { bloco, pequeno };
}

/**
 * Constrói piso, grade de referência e paredes perimetrais da sala do CPD.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 */
function construirSala(cena, bloco) {
  bloco(8, 0.1, 6, criarMaterial(PALETA.piso), 0, -0.05, 0, cena, false);

  const juntasPiso = new THREE.GridHelper(8, 13, PALETA.piso, PALETA.piso);
  juntasPiso.scale.z = 6 / 8;
  juntasPiso.position.y = 0.002;
  cena.add(juntasPiso);

  bloco(8.1, 3, 0.1, criarMaterial(PALETA.parede), -0.05, 1.5, -3.05);
  bloco(0.1, 3, 6, criarMaterial(PALETA.parede), -4.05, 1.5, 0);
  bloco(0.1, 3, 6, criarMaterial(PALETA.parede), 4.05, 1.5, 0);
}

/**
 * Constrói a carcaça estrutural do rack em acabamento azul noturno.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 * @returns {THREE.Group}
 */
function construirEstruturaRack(cena, bloco) {
  const grupoRack = new THREE.Group();
  cena.add(grupoRack);

  const { x: rx, z: rz, largura: rl, altura: ra, profundidade: rp } = RACK;
  const materialRack = criarMaterial(PALETA.rack, { metalness: 0.35, roughness: 0.55 });
  const materialLateral = criarMaterial(PALETA.rackLateral, { metalness: 0.35, roughness: 0.5 });

  bloco(rl, 0.05, rp, materialRack, rx, ra - 0.025, rz, grupoRack);
  bloco(rl, 0.06, rp, materialRack, rx, 0.03, rz, grupoRack);
  bloco(0.02, ra - 0.11, rp, materialLateral, rx - rl / 2 + 0.01, ra / 2, rz, grupoRack);
  bloco(0.02, ra - 0.11, rp, materialLateral, rx + rl / 2 - 0.01, ra / 2, rz, grupoRack);
  bloco(rl - 0.04, ra - 0.11, 0.02, materialRack, rx, ra / 2, rz - rp / 2 + 0.01, grupoRack);

  return grupoRack;
}

/**
 * Constrói a porta frontal de vidro temperado com moldura azul noturna e dobradiça.
 * @param {THREE.Group} grupoRack
 * @param {Function} bloco
 * @returns {{ dobradicaVidro: THREE.Group, vidro: THREE.Mesh }}
 */
function construirPortaVidroRack(grupoRack, bloco) {
  const { x: rx, z: rz, largura: rl, altura: ra, profundidade: rp } = RACK;
  const frenteRack = rz + rp / 2;
  const alturaInterna = ra - 0.11;
  const yCentro = ra / 2;
  const xDobradica = rx - rl / 2 + 0.02;

  const dobradicaVidro = new THREE.Group();
  dobradicaVidro.position.set(xDobradica, 0, frenteRack + 0.01);
  grupoRack.add(dobradicaVidro);

  const larguraPorta = rl - 0.04;
  const materialMoldura = criarMaterial(PALETA.rackLateral, {
    metalness: 0.5,
    roughness: 0.35,
  });

  // Moldura superior, inferior e laterais relativas ao pivô da dobradiça
  bloco(larguraPorta, 0.035, 0.02, materialMoldura, larguraPorta / 2, 0.06 + 0.0175, 0, dobradicaVidro);
  bloco(larguraPorta, 0.035, 0.02, materialMoldura, larguraPorta / 2, ra - 0.05 - 0.0175, 0, dobradicaVidro);
  bloco(0.028, alturaInterna, 0.02, materialMoldura, 0.014, yCentro, 0, dobradicaVidro);
  bloco(0.028, alturaInterna, 0.02, materialMoldura, larguraPorta - 0.014, yCentro, 0, dobradicaVidro);

  // Painel de vidro com transparência controlada para preservar a leitura dos LEDs internos
  const materialVidro = new THREE.MeshPhysicalMaterial({
    color: PALETA.vidroRack,
    transparent: true,
    opacity: 0.22,
    roughness: 0.08,
    metalness: 0.1,
    reflectivity: 0.9,
    depthWrite: false,
  });

  const vidro = new THREE.Mesh(
    new THREE.BoxGeometry(larguraPorta - 0.056, alturaInterna - 0.07, 0.008),
    materialVidro
  );
  vidro.position.set(larguraPorta / 2, yCentro, 0);
  dobradicaVidro.add(vidro);

  // Puxador vertical metálico na borda de abertura
  bloco(
    0.012,
    0.26,
    0.024,
    criarMaterial(PALETA.metal, { metalness: 0.85, roughness: 0.25 }),
    larguraPorta - 0.042,
    yCentro,
    0.018,
    dobradicaVidro,
    false
  );

  return { dobradicaVidro, vidro };
}

/**
 * Constrói o módulo UPS com visor digital e LED indicativo de entrada.
 * @param {THREE.Group} grupoRack
 * @param {Function} bloco
 * @param {Function} pequeno
 */
function construirUps(grupoRack, bloco, pequeno) {
  const { x: rx, larguraEquipamento: larg, profundidadeEquipamento: prof } = RACK;
  const visorUps = criarVisor(256, 64);
  const yUps = calcularYDoU(RACK.unidadeInicialUps, RACK.alturaUUps);

  bloco(
    larg,
    RACK.alturaUUps * UNIDADE_U - 0.004,
    prof,
    criarMaterial(PALETA.upsChassi, { metalness: 0.35, roughness: 0.5 }),
    rx,
    yUps,
    FRENTE_EQUIPAMENTO - prof / 2,
    grupoRack
  );

  const painelVisor = new THREE.Mesh(
    new THREE.PlaneGeometry(0.15, 0.038),
    new THREE.MeshBasicMaterial({ map: visorUps.textura, toneMapped: false })
  );
  painelVisor.position.set(rx - 0.12, yUps + 0.01, FRENTE_EQUIPAMENTO + 0.004);
  grupoRack.add(painelVisor);

  const materialLedUps = criarMaterialLed(COR.ok);
  pequeno(0.012, 0.012, 0.004, materialLedUps, rx + 0.16, yUps + 0.03, FRENTE_EQUIPAMENTO + 0.004, grupoRack);

  return { visorUps, materialLedUps };
}

/**
 * Gerencia a alocação e atualização dos blocos de servidores montados no rack.
 * @param {THREE.Group} grupoRack
 * @param {Function} bloco
 * @param {Function} pequeno
 */
function construirGerenciadorServidores(grupoRack, bloco, pequeno) {
  const servidores3d = [];
  let assinaturaAnterior = '';

  function sincronizar(listaServidores) {
    const lista = Array.isArray(listaServidores) ? listaServidores.slice(0, RACK.maxServidores) : [];
    const assinatura = lista.map((srv, idx) => `${srv?.id ?? idx}:${srv?.nome ?? ''}`).join(',');

    if (assinatura === assinaturaAnterior) return;
    assinaturaAnterior = assinatura;

    for (const item of servidores3d) {
      grupoRack.remove(item.grupo);
    }
    servidores3d.length = 0;

    const { x: rx, larguraEquipamento: larg, profundidadeEquipamento: prof } = RACK;
    const materialChassi = criarMaterial(PALETA.frente, { metalness: 0.35, roughness: 0.45 });

    lista.forEach((srv, indice) => {
      const grupo = new THREE.Group();
      const unidade = RACK.unidadeInicialServidores - indice * RACK.passoUServidores;
      grupo.position.set(rx, calcularYDoU(unidade, RACK.alturaUServidores), 0);

      bloco(
        larg,
        RACK.alturaUServidores * UNIDADE_U - 0.004,
        prof,
        materialChassi,
        0,
        0,
        FRENTE_EQUIPAMENTO - prof / 2,
        grupo
      );

      const materialEstado = criarMaterialLed(COR.ok, 1.8);
      pequeno(0.012, 0.012, 0.004, materialEstado, larg / 2 - 0.03, 0.018, FRENTE_EQUIPAMENTO + 0.006, grupo);

      grupoRack.add(grupo);
      servidores3d.push({ id: srv?.id ?? `srv-${indice}`, grupo, materialEstado });
    });
  }

  return { servidores3d, sincronizar };
}

/**
 * Constrói tomada de parede, cabo de alimentação curvo e esferas de pulso energético.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 * @param {Function} pequeno
 */
function construirEnergiaECabo(cena, bloco, pequeno) {
  const tomada = new THREE.Group();
  tomada.position.set(-0.6, 0.42, -2.98);
  bloco(0.15, 0.22, 0.025, criarMaterial(0xd6d3cc), 0, 0, 0, tomada);

  const materialTomada = criarMaterialLed(COR.ok, 1.2);
  pequeno(0.02, 0.02, 0.01, materialTomada, 0.045, 0.07, 0.016, tomada);
  cena.add(tomada);

  const curvaCabo = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.6, 0.32, -2.96),
    new THREE.Vector3(-0.58, 0.03, -2.86),
    new THREE.Vector3(-0.3, 0.03, -2.66),
    new THREE.Vector3(RACK.x - 0.15, 0.03, RACK.z - 0.2),
    new THREE.Vector3(RACK.x - 0.15, 0.1, RACK.z + 0.1),
  ]);

  cena.add(new THREE.Mesh(new THREE.TubeGeometry(curvaCabo, 48, 0.012, 8, false), criarMaterial(0x121418)));

  const fases = [0, 1 / 3, 2 / 3];
  const geometriaPulso = new THREE.SphereGeometry(0.016, 10, 8);
  const pulsos = fases.map((fase) => {
    const material = new THREE.MeshBasicMaterial({
      color: COR.ok,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometriaPulso, material);
    mesh.visible = false;
    mesh.userData.fase = fase;
    cena.add(mesh);
    return mesh;
  });

  return { materialTomada, curvaCabo, pulsos };
}

/**
 * Constrói o ar-condicionado de parede, gotas de condensação e poça expansível no piso.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 * @param {Function} pequeno
 */
function construirClimatizacaoEAgua(cena, bloco, pequeno) {
  const arCondicionado = new THREE.Group();
  arCondicionado.position.set(-2.15, 2.5, -2.84);
  bloco(1.5, 0.38, 0.28, criarMaterial(0xd9d8d2, { roughness: 0.6 }), 0, 0, 0, arCondicionado);
  pequeno(1.3, 0.035, 0.01, criarMaterial(0x2a2d33), 0, -0.13, 0.145, arCondicionado);
  cena.add(arCondicionado);

  const posicaoPoca = new THREE.Vector3(-2.15, 0.006, -2.2);
  const poca = new THREE.Mesh(
    new THREE.CircleGeometry(0.85, 40),
    new THREE.MeshStandardMaterial({
      color: COR.agua,
      transparent: true,
      opacity: 0.55,
      roughness: 0.1,
      metalness: 0.2,
    })
  );
  poca.rotation.x = -Math.PI / 2;
  poca.position.copy(posicaoPoca);
  poca.scale.setScalar(ESCALA_POCA_OCULTA);
  poca.visible = false;
  cena.add(poca);

  const geometriaGota = new THREE.SphereGeometry(0.022, 8, 8);
  geometriaGota.scale(1, 1.6, 1);
  const materialGota = criarMaterial(COR.agua, { roughness: 0.1 });
  const gotas = [];

  for (let i = 0; i < 4; i++) {
    const gota = new THREE.Mesh(geometriaGota, materialGota);
    gota.visible = false;
    gota.userData = { fase: i / 4, dx: (i - 1.5) * 0.18 };
    cena.add(gota);
    gotas.push(gota);
  }

  return { arCondicionado, poca, gotas };
}

/**
 * Constrói a porta da sala técnica, maçaneta e batente com sinalização de estado.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 */
function construirPorta(cena, bloco) {
  const dobradica = new THREE.Group();
  dobradica.position.set(-3.98, 0, -1.88);
  bloco(0.045, 2.08, 0.96, criarMaterial(0x4a4f57, { roughness: 0.6 }), 0, 1.04, 0.48, dobradica);
  bloco(0.05, 0.03, 0.12, criarMaterial(PALETA.metal, { metalness: 0.8, roughness: 0.3 }), 0.04, 1.0, 0.82, dobradica);
  cena.add(dobradica);

  const materialBatente = criarMaterial(PALETA.batenteNormal);
  bloco(0.05, 0.05, 1.06, materialBatente, -3.97, 2.1, -1.4);
  bloco(0.05, 2.1, 0.05, materialBatente, -3.97, 1.05, -1.91);
  bloco(0.05, 2.1, 0.05, materialBatente, -3.97, 1.05, -0.89);

  return { dobradica, materialBatente };
}

/**
 * Constrói o sensor ambiental com visor LCD, LED de telemetria e o giroflex de sinalização.
 * @param {THREE.Scene} cena
 * @param {Function} bloco
 * @param {Function} pequeno
 */
function construirSensorEGiroflex(cena, bloco, pequeno) {
  const sensor = new THREE.Group();
  sensor.position.set(-1.15, 1.45, -2.97);
  bloco(0.16, 0.22, 0.06, criarMaterial(0xd6d3cc, { roughness: 0.7 }), 0, 0, 0, sensor);

  const materialLedSensor = criarMaterialLed(COR.info, ANIMACAO.intensidadeSensorNormal);
  pequeno(0.012, 0.012, 0.008, materialLedSensor, -0.05, 0.08, 0.032, sensor);

  const visorSensor = criarVisor(256, 128);
  const telaSensor = new THREE.Mesh(
    new THREE.PlaneGeometry(0.12, 0.06),
    new THREE.MeshBasicMaterial({ map: visorSensor.textura, toneMapped: false })
  );
  telaSensor.position.set(0, -0.02, 0.031);
  sensor.add(telaSensor);
  cena.add(sensor);

  const giroflex = new THREE.Group();
  giroflex.position.set(RACK.x + 0.2, RACK.altura, RACK.z + 0.25);
  giroflex.visible = false;

  const materialGiroflex = criarMaterial(0x5a2a2e, {
    emissive: COR.alerta,
    emissiveIntensity: 0,
    roughness: 0.4,
  });

  giroflex.add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.025, 20), criarMaterial(0x2a2e35)));
  const cupula = new THREE.Mesh(
    new THREE.SphereGeometry(0.04, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2),
    materialGiroflex
  );
  cupula.position.y = 0.025;
  giroflex.add(cupula);
  cena.add(giroflex);

  return { materialLedSensor, visorSensor, giroflex, materialGiroflex };
}

/**
 * Inicializa a cena 3D interativa do NOC/CPD dentro do elemento `caixa`.
 * @param {HTMLElement} caixa - Contêiner DOM que receberá o canvas WebGL.
 * @returns {{
 *   viva: boolean,
 *   atualizar: (dados?: { ambiente?: Record<string, unknown>, servidores?: Array<Record<string, unknown>> }) => void,
 *   destruir: () => void,
 *   entrarManutencao: (config?: {
 *     cenario?: string,
 *     descricao?: string,
 *     abrirPortaRack?: boolean,
 *     ambiente?: Record<string, unknown>,
 *     servidores?: Array<Record<string, unknown>>,
 *     silenciarGiroflex?: boolean
 *   }) => Record<string, unknown>,
 *   simularCenarioManutencao: (nomeCenario: string) => Record<string, unknown>,
 *   sairManutencao: () => Record<string, unknown>,
 *   obterEstadoManutencao: () => Record<string, unknown>
 * }}
 */
export function criarCena(caixa) {
  if (!caixa || !(caixa instanceof HTMLElement)) {
    throw new TypeError('criarCena exige um elemento HTMLElement válido como contêiner.');
  }

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setClearColor(PALETA.fundo, 1);
  caixa.appendChild(renderer.domElement);

  const cena = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  camera.position.copy(
    VISTA_INICIAL.alvo.clone().add(VISTA_INICIAL.direcao.clone().multiplyScalar(VISTA_INICIAL.distancia))
  );

  const controles = new OrbitControls(camera, renderer.domElement);
  controles.target.copy(VISTA_INICIAL.alvo);
  controles.enableDamping = true;
  controles.dampingFactor = VISTA_INICIAL.dampingFactor;
  controles.enablePan = true;
  controles.screenSpacePanning = true;
  controles.minZoom = VISTA_INICIAL.minZoom;
  controles.maxZoom = VISTA_INICIAL.maxZoom;
  controles.minPolarAngle = VISTA_INICIAL.minPolarAngle;
  controles.maxPolarAngle = VISTA_INICIAL.maxPolarAngle;
  controles.minAzimuthAngle = VISTA_INICIAL.minAzimuthAngle;
  controles.maxAzimuthAngle = VISTA_INICIAL.maxAzimuthAngle;
  controles.update();

  const luzCeu = new THREE.HemisphereLight(0xf1f5f9, 0x23272e, 1.8);
  cena.add(luzCeu);

  const luzPrincipal = new THREE.DirectionalLight(0xffffff, 1.6);
  luzPrincipal.position.set(-3, 9, 5);
  luzPrincipal.castShadow = true;
  luzPrincipal.shadow.mapSize.set(2048, 2048);
  Object.assign(luzPrincipal.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 });
  luzPrincipal.shadow.bias = -0.0004;
  cena.add(luzPrincipal);

  const luzEmergencia = new THREE.PointLight(COR.alerta, 0, 10, 1.3);
  luzEmergencia.position.set(-0.5, 2.8, -1.4);
  cena.add(luzEmergencia);

  const materialContorno = new THREE.LineBasicMaterial({
    color: PALETA.contorno,
    transparent: true,
    opacity: 0.55,
  });

  const { bloco, pequeno } = criarConstrutorBlocos(cena, materialContorno);
  construirSala(cena, bloco);

  const grupoRack = construirEstruturaRack(cena, bloco);
  const { dobradicaVidro } = construirPortaVidroRack(grupoRack, bloco);
  const { visorUps, materialLedUps } = construirUps(grupoRack, bloco, pequeno);
  const gerenciadorServidores = construirGerenciadorServidores(grupoRack, bloco, pequeno);
  const { materialTomada, curvaCabo, pulsos } = construirEnergiaECabo(cena, bloco, pequeno);
  const { arCondicionado, poca, gotas } = construirClimatizacaoEAgua(cena, bloco, pequeno);
  const { dobradica, materialBatente } = construirPorta(cena, bloco);
  const { materialLedSensor, visorSensor, giroflex, materialGiroflex } = construirSensorEGiroflex(
    cena,
    bloco,
    pequeno
  );

  const pontoPulsoTemp = new THREE.Vector3();

  const alvo = {
    porta: 0,
    portaVidro: 0,
    poca: ESCALA_POCA_OCULTA,
    agua: false,
    emergencia: false,
    energiaOk: false,
    giroflexAtivo: false,
    corGiroflex: COR.alerta,
    online: true,
    alertaSensor: false,
  };

  const manutencao = {
    ativa: false,
    cenario: null,
    descricao: null,
    iniciadoEm: null,
    abrirPortaRack: false,
    silenciarGiroflex: false,
    ultimoSnapshotOperacional: null,
    historico: [],
  };

  function registrarEventoManutencao(evento, detalhes = {}) {
    manutencao.historico.push({
      evento,
      timestamp: new Date().toISOString(),
      ...detalhes,
    });
    if (manutencao.historico.length > LIMITE_HISTORICO_MANUTENCAO) {
      manutencao.historico.shift();
    }
  }

  function sincronizarAlertas(temCritico, temAviso) {
    if (manutencao.ativa && manutencao.silenciarGiroflex) {
      alvo.giroflexAtivo = false;
      return;
    }
    alvo.giroflexAtivo = temCritico || temAviso;
    alvo.corGiroflex = temCritico ? COR.alerta : COR.atencao;
  }

  function aplicarEstadoInterno(dados = {}, opcoes = {}) {
    const normalizado = mesclarDadosOperacionais(dados);
    const { ambiente, problemas, servidores: listaServidores } = normalizado;
    const online = ambiente.online;
    const semEnergia = online && ambiente.energia === 0;
    const energiaOk = online && ambiente.energia === 1;
    const temAgua = online && ambiente.agua === 1;
    const portaAberta = online && ambiente.porta === 1;
    const temInvasao = online && ambiente.invasoes > 0;
    const abrirPortaRack = Boolean(opcoes.abrirPortaRack ?? manutencao.abrirPortaRack);

    gerenciadorServidores.sincronizar(listaServidores);

    let algumServidorCritico = false;
    let algumServidorAtencao = false;

    listaServidores.forEach((srv, indice) => {
      const alvoSrv = gerenciadorServidores.servidores3d[indice];
      if (!alvoSrv) return;

      const corSrv = corEstadoServidor(srv, online);
      pintarMaterial(alvoSrv.materialEstado, corSrv);

      if (corSrv === COR.alerta) algumServidorCritico = true;
      if (corSrv === COR.atencao) algumServidorAtencao = true;
    });

    pintarMaterial(materialTomada, semEnergia ? COR.alerta : COR.ok);
    pintarMaterial(materialLedUps, semEnergia ? COR.atencao : COR.ok);

    alvo.emergencia = semEnergia;
    alvo.energiaOk = energiaOk;

    if (!online || ambiente.energia === null || ambiente.energia === undefined) {
      visorUps.escrever(['UPS', 'ENTRADA --', PALETA.visorTextoNeutro]);
    } else if (semEnergia) {
      visorUps.escrever(['UPS', 'ENTRADA FALHA', PALETA.visorTextoAlerta]);
    } else {
      visorUps.escrever(['UPS', 'ENTRADA OK', PALETA.visorTextoOk]);
    }

    alvo.agua = temAgua;
    alvo.poca = temAgua ? 1 : ESCALA_POCA_OCULTA;

    alvo.porta = portaAberta ? ANGULO_PORTA_ABERTA : 0;
    alvo.portaVidro = abrirPortaRack ? ANGULO_PORTA_VIDRO_ABERTA : 0;
    materialBatente.color.set(portaAberta || temInvasao ? COR.alerta : PALETA.batenteNormal);

    const temperatura = online ? ambiente.temperatura : null;
    const umidade = ambiente.umidade === null ? '--' : ambiente.umidade.toFixed(1);

    if (temperatura === null) {
      visorSensor.escrever(['--.-', online ? 'DHT?' : 'OFF', PALETA.visorTextoNeutro], true);
    } else {
      visorSensor.escrever([`${temperatura.toFixed(1)}°`, `${umidade}%`, PALETA.visorTextoSensor], true);
    }

    pintarMaterial(materialLedSensor, online ? COR.info : COR.alerta);

    alvo.online = online;
    alvo.alertaSensor = temAgua || portaAberta || semEnergia || temInvasao;

    const temCritico = semEnergia || temAgua || temInvasao || algumServidorCritico || problemas.critico;
    const temAviso = portaAberta || algumServidorAtencao || problemas.aviso;
    sincronizarAlertas(temCritico, temAviso);
  }

  /**
   * Atualiza a cena com telemetria operacional, respeitando o modo de manutenção ativo.
   * O snapshot operacional é sempre preservado para restauração ao sair da manutenção.
   * @param {{ ambiente?: Record<string, unknown>, servidores?: Array<Record<string, unknown>> }} [dados={}]
   */
  function atualizar(dados = {}) {
    const normalizado = mesclarDadosOperacionais(dados);
    manutencao.ultimoSnapshotOperacional = normalizado;
    if (manutencao.ativa) return;
    aplicarEstadoInterno(normalizado, { abrirPortaRack: false });
  }

  /**
   * Retorna o estado atual do módulo de manutenção, cenários disponíveis e histórico.
   */
  function obterEstadoManutencao() {
    return {
      ativa: manutencao.ativa,
      cenario: manutencao.cenario,
      descricao: manutencao.descricao,
      iniciadoEm: manutencao.iniciadoEm,
      abrirPortaRack: manutencao.abrirPortaRack,
      silenciarGiroflex: manutencao.silenciarGiroflex,
      cenariosDisponiveis: Object.keys(CENARIOS_MANUTENCAO),
      historico: manutencao.historico.map((item) => ({ ...item })),
    };
  }

  /**
   * Entra em modo de manutenção com overrides opcionais de ambiente, servidores e giroflex.
   * @param {{
   *   cenario?: string,
   *   descricao?: string,
   *   abrirPortaRack?: boolean,
   *   ambiente?: Record<string, unknown>,
   *   servidores?: Array<Record<string, unknown>>,
   *   silenciarGiroflex?: boolean
   * }} [config={}]
   */
  function entrarManutencao(config = {}) {
    const cfg = config && typeof config === 'object' ? config : {};

    if (!manutencao.ultimoSnapshotOperacional) {
      manutencao.ultimoSnapshotOperacional = mesclarDadosOperacionais({
        ambiente: {
          online: alvo.online,
          energia: alvo.emergencia ? 0 : alvo.energiaOk ? 1 : null,
          agua: alvo.agua ? 1 : 0,
          porta: alvo.porta > 0 ? 1 : 0,
          invasoes: 0,
        },
        servidores: gerenciadorServidores.servidores3d.map((s, i) => ({
          id: s.id,
          nome: `SRV-${String(i + 1).padStart(2, '0')}`,
          estado: 'ok',
          cpu: 25,
        })),
      });
    }

    manutencao.ativa = true;
    manutencao.cenario = String(cfg.cenario ?? 'customizada');
    manutencao.descricao = String(cfg.descricao ?? 'Janela de manutenção técnica ativa');
    manutencao.iniciadoEm = new Date().toISOString();
    manutencao.abrirPortaRack = Boolean(cfg.abrirPortaRack);
    manutencao.silenciarGiroflex = Boolean(cfg.silenciarGiroflex);

    const payload = {
      ambiente: {
        ...(manutencao.ultimoSnapshotOperacional?.ambiente ?? {}),
        ...(cfg.ambiente ?? {}),
      },
      servidores: Array.isArray(cfg.servidores)
        ? cfg.servidores
        : manutencao.ultimoSnapshotOperacional?.servidores ?? [],
    };

    aplicarEstadoInterno(payload, { abrirPortaRack: manutencao.abrirPortaRack });
    registrarEventoManutencao('entrar_manutencao', {
      cenario: manutencao.cenario,
      abrirPortaRack: manutencao.abrirPortaRack,
      silenciarGiroflex: manutencao.silenciarGiroflex,
    });

    return obterEstadoManutencao();
  }

  /**
   * Executa um cenário pré-definido de manutenção a partir do catálogo `CENARIOS_MANUTENCAO`.
   * @param {string} nomeCenario
   */
  function simularCenarioManutencao(nomeCenario) {
    const chave = String(nomeCenario ?? '').trim();
    const predefinido = CENARIOS_MANUTENCAO[chave];
    if (!predefinido) {
      const disponiveis = Object.keys(CENARIOS_MANUTENCAO).join(', ');
      throw new Error(`Cenário de manutenção desconhecido: '${chave}'. Disponíveis: ${disponiveis}.`);
    }

    return entrarManutencao({
      cenario: chave,
      descricao: predefinido.descricao,
      abrirPortaRack: predefinido.abrirPortaRack,
      ambiente: predefinido.ambiente,
      servidores: predefinido.servidores,
      silenciarGiroflex: predefinido.silenciarGiroflex,
    });
  }

  /**
   * Encerra o modo de manutenção e restaura o último snapshot operacional conhecido.
   */
  function sairManutencao() {
    const cenarioAnterior = manutencao.cenario;
    const snapshot = manutencao.ultimoSnapshotOperacional;

    manutencao.ativa = false;
    manutencao.cenario = null;
    manutencao.descricao = null;
    manutencao.iniciadoEm = null;
    manutencao.abrirPortaRack = false;
    manutencao.silenciarGiroflex = false;

    if (snapshot) {
      aplicarEstadoInterno(snapshot, { abrirPortaRack: false });
    }

    registrarEventoManutencao('sair_manutencao', {
      cenarioAnterior,
      restaurouSnapshot: Boolean(snapshot),
    });

    return obterEstadoManutencao();
  }

  function animarPulsosEnergia(tempo) {
    for (const pulso of pulsos) {
      if (!alvo.energiaOk) {
        pulso.visible = false;
        pulso.material.opacity = 0;
        continue;
      }

      pulso.visible = true;
      const progresso = (tempo * ANIMACAO.velocidadePulso + pulso.userData.fase) % 1;
      curvaCabo.getPointAt(progresso, pontoPulsoTemp);
      pulso.position.copy(pontoPulsoTemp);
      pulso.material.color.setHex(COR.ok);
      pulso.material.opacity = Math.sin(progresso * Math.PI) * 0.85;
    }
  }

  function animarGotasEAmbiente(tempo, dt) {
    dobradica.rotation.y = interpolarSuave(dobradica.rotation.y, alvo.porta, ANIMACAO.velocidadePortaSala, dt);
    dobradicaVidro.rotation.y = interpolarSuave(
      dobradicaVidro.rotation.y,
      alvo.portaVidro,
      ANIMACAO.velocidadePortaVidro,
      dt
    );

    const escalaPoca = interpolarSuave(
      poca.scale.x,
      alvo.poca,
      alvo.agua ? ANIMACAO.velocidadePocaAtiva : ANIMACAO.velocidadePocaRecuo,
      dt
    );
    poca.scale.setScalar(escalaPoca);
    poca.visible = escalaPoca > 0.01;

    for (const gota of gotas) {
      gota.visible = alvo.agua;
      if (!gota.visible) continue;

      const ciclo = (tempo * ANIMACAO.velocidadeGota + gota.userData.fase) % 1;
      gota.position.set(
        arCondicionado.position.x + gota.userData.dx,
        ANIMACAO.alturaInicialGota * (1 - ciclo * ciclo),
        arCondicionado.position.z + ANIMACAO.offsetZGota
      );
    }

    const fatorLuz = alvo.emergencia ? ANIMACAO.fatorLuzPrincipalEmergencia : 1;
    luzPrincipal.intensity = interpolarSuave(
      luzPrincipal.intensity,
      1.6 * fatorLuz,
      ANIMACAO.velocidadeLuzPrincipal,
      dt
    );
    luzCeu.intensity = interpolarSuave(
      luzCeu.intensity,
      1.8 * (alvo.emergencia ? ANIMACAO.fatorLuzCeuEmergencia : 1),
      ANIMACAO.velocidadeLuzCeu,
      dt
    );
    luzEmergencia.intensity = alvo.emergencia
      ? ANIMACAO.luzEmergenciaBase +
        ANIMACAO.luzEmergenciaOscilacao * Math.sin(tempo * ANIMACAO.velocidadeLuzEmergencia)
      : interpolarSuave(luzEmergencia.intensity, 0, ANIMACAO.velocidadeLuzEmergenciaApagar, dt);
  }

  function animarSinalizacao(tempo, dt) {
    giroflex.visible = alvo.giroflexAtivo;
    const alertaGrave = alvo.corGiroflex === COR.alerta;

    if (alvo.giroflexAtivo) {
      giroflex.rotation.y += dt * (alertaGrave ? ANIMACAO.rotacaoGiroflexCritico : ANIMACAO.rotacaoGiroflexAviso);
      materialGiroflex.emissive.setHex(alvo.corGiroflex);
      materialGiroflex.emissiveIntensity =
        ANIMACAO.intensidadeGiroflexBase +
        Math.sin(tempo * (alertaGrave ? ANIMACAO.frequenciaGiroflexCritico : ANIMACAO.frequenciaGiroflexAviso));
    } else {
      materialGiroflex.emissiveIntensity = 0;
    }

    if (!alvo.online) {
      materialLedSensor.emissiveIntensity = 0;
    } else if (alvo.alertaSensor) {
      materialLedSensor.emissiveIntensity =
        Math.floor(tempo * ANIMACAO.frequenciaPiscaSensor) % 2
          ? ANIMACAO.intensidadeSensorAlertaAlto
          : ANIMACAO.intensidadeSensorAlertaBaixo;
    } else {
      materialLedSensor.emissiveIntensity = ANIMACAO.intensidadeSensorNormal;
    }
  }

  const relogio = new THREE.Clock();
  let quadroAnimacao = 0;
  const estadoCiclo = { viva: true };

  function animar() {
    if (!estadoCiclo.viva) return;
    if (!caixa.isConnected) {
      destruir();
      return;
    }

    quadroAnimacao = requestAnimationFrame(animar);
    const dt = Math.min(relogio.getDelta(), 0.1);
    const tempo = relogio.elapsedTime;

    animarGotasEAmbiente(tempo, dt);
    animarPulsosEnergia(tempo);
    animarSinalizacao(tempo, dt);

    controles.update();
    renderer.render(cena, camera);
  }

  function redimensionar() {
    if (!estadoCiclo.viva) return;

    const largura = Math.max(200, caixa.clientWidth);
    const altura = Math.max(200, caixa.clientHeight);
    renderer.setSize(largura, altura);

    const aspecto = largura / altura;
    camera.top = ALTURA_VISTA_ORTHO / 2;
    camera.bottom = -ALTURA_VISTA_ORTHO / 2;
    camera.left = (-ALTURA_VISTA_ORTHO * aspecto) / 2;
    camera.right = (ALTURA_VISTA_ORTHO * aspecto) / 2;

    const zoomAjustado = aspecto < 1.5 ? 0.85 * (aspecto / 1.5) + 0.15 : 1;
    camera.zoom = zoomAjustado;
    camera.updateProjectionMatrix();
  }

  /**
   * Interrompe o loop de animação e libera geometrias, materiais, texturas e o WebGLRenderer.
   */
  function destruir() {
    if (!estadoCiclo.viva) return;
    estadoCiclo.viva = false;
    cancelAnimationFrame(quadroAnimacao);
    observadorTamanho.disconnect();
    controles.dispose();

    const geometriasDescartadas = new Set();
    const materiaisDescartados = new Set();

    cena.traverse((objeto) => {
      if (objeto.geometry && !geometriasDescartadas.has(objeto.geometry)) {
        geometriasDescartadas.add(objeto.geometry);
        objeto.geometry.dispose();
      }

      if (!objeto.material) return;
      const materiais = Array.isArray(objeto.material) ? objeto.material : [objeto.material];
      for (const material of materiais) {
        if (!material || materiaisDescartados.has(material)) continue;
        materiaisDescartados.add(material);
        material.map?.dispose?.();
        material.dispose?.();
      }
    });

    renderer.renderLists?.dispose?.();
    renderer.dispose();
    if (renderer.domElement.parentElement === caixa) {
      caixa.removeChild(renderer.domElement);
    }
  }

  const observadorTamanho = new ResizeObserver(redimensionar);
  observadorTamanho.observe(caixa);
  redimensionar();
  animar();

  return Object.assign(estadoCiclo, {
    atualizar,
    destruir,
    entrarManutencao,
    simularCenarioManutencao,
    sairManutencao,
    obterEstadoManutencao,
  });
}