/**
 * @fileoverview Constantes, paletas e catálogo de cenários do NOC/CPD.
 * Imports via importmap ('three' → ./vendor/three.module.min.js).
 */
import * as THREE from 'three';

export const COR = Object.freeze({
  ok: 0x73bf69, atencao: 0xff9830, alerta: 0xf2495c,
  neutro: 0x6e7681, agua: 0x5ea8e6, info: 0x5794f2,
});

export const PALETA = Object.freeze({
  fundo: 0x15181d, piso: 0x353a43, parede: 0x2b2f37,
  rack: 0x101c2e, rackLateral: 0x172840, frente: 0x203554,
  upsChassi: 0x132033, contorno: 0x080d14, metal: 0x8b93a0,
  batenteNormal: 0x3a3f47, vidroRack: 0x7cb8e8,
  visorFundo: '#0e1114', visorTextoNeutro: '#8b949e',
  visorTextoOk: '#9fd89a', visorTextoAlerta: '#ff9830',
  visorTextoSensor: '#d7dbe0',
});

export const RACK = Object.freeze({
  x: 0.35, z: -2.15, largura: 0.66, altura: 2.05, profundidade: 1.0,
  larguraEquipamento: 0.5, profundidadeEquipamento: 0.78,
  maxServidores: 10, unidadeInicialServidores: 37,
  passoUServidores: 2, alturaUServidores: 2,
  unidadeInicialUps: 1, alturaUUps: 3,
  cpuAlerta: 85, cpuAtencao: 70,
});

export const UNIDADE_U = 0.0445;
export const BASE_PRIMEIRO_U = 0.09;
export const FRENTE_EQUIPAMENTO = RACK.z + RACK.profundidade / 2 - 0.05;
export const ALTURA_VISTA_ORTHO = 6.4;
export const ESCALA_POCA_OCULTA = 0.001;
export const ANGULO_PORTA_ABERTA = 1.2;
export const ANGULO_PORTA_VIDRO_ABERTA = -1.35;
export const LIMITE_HISTORICO_MANUTENCAO = 30;

export const ANIMACAO = Object.freeze({
  velocidadePulso: 0.45, velocidadeGota: 0.6,
  alturaInicialGota: 2.3, offsetZGota: 0.25,
  velocidadePortaSala: 3.0, velocidadePortaVidro: 3.2,
  velocidadePocaAtiva: 0.6, velocidadePocaRecuo: 2.0,
  fatorLuzPrincipalEmergencia: 0.35, fatorLuzCeuEmergencia: 0.4,
  velocidadeLuzPrincipal: 2.0, velocidadeLuzCeu: 2.0,
  velocidadeLuzEmergenciaApagar: 4.0,
  luzEmergenciaBase: 10, luzEmergenciaOscilacao: 8,
  velocidadeLuzEmergencia: 4,
  rotacaoGiroflexCritico: 5.0, rotacaoGiroflexAviso: 2.5,
  intensidadeGiroflexBase: 1.5,
  frequenciaGiroflexCritico: 10, frequenciaGiroflexAviso: 5,
  frequenciaPiscaSensor: 8,
  intensidadeSensorAlertaAlto: 1.8,
  intensidadeSensorAlertaBaixo: 0.2,
  intensidadeSensorNormal: 1.4,
});

export const VISTA_INICIAL = Object.freeze({
  alvo: new THREE.Vector3(-0.9, 0.85, -1.3),
  direcao: new THREE.Vector3(0.55, 0.72, 1).normalize(),
  distancia: 22, zoom: 1, minZoom: 0.6, maxZoom: 4,
  dampingFactor: 0.08, minPolarAngle: 0.2, maxPolarAngle: 1.4,
  minAzimuthAngle: -0.5, maxAzimuthAngle: 1.7,
});

export const CENARIOS_MANUTENCAO = Object.freeze({
  preventiva_porta: Object.freeze({
    descricao: 'Janela preventiva com porta aberta e servidor SRV-02 em manutenção',
    abrirPortaRack: true,
    ambiente: Object.freeze({ online: true, energia: 1, agua: 0, porta: 1, invasoes: 0, temperatura: 22.5, umidade: 47 }),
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
    ambiente: Object.freeze({ online: true, energia: 1, agua: 1, porta: 0, invasoes: 0, temperatura: 25.8, umidade: 68 }),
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
    ambiente: Object.freeze({ online: true, energia: 0, agua: 0, porta: 0, invasoes: 0, temperatura: 24.0, umidade: 48 }),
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
    ambiente: Object.freeze({ online: true, energia: 1, agua: 0, porta: 0, invasoes: 1, temperatura: 22.0, umidade: 46 }),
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
    ambiente: Object.freeze({ online: true, energia: 1, agua: 0, porta: 0, invasoes: 0, temperatura: 21.5, umidade: 45 }),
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
