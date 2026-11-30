<#
.SYNOPSIS
  Etapa 2 — Gera os arquivos-fonte do noc3d refatorado.
  - Não sobrescreve sem perguntar.
  - Grava em UTF-8 sem BOM (evita erro de importmap em alguns servidores).
#>

$ErrorActionPreference = 'Stop'
$raiz = (Get-Location).Path
$noc  = Join-Path $raiz 'grafana/noc'
$js   = Join-Path $noc  'js'
$css  = Join-Path $noc  'css'
$cfg  = Join-Path $noc  'config'

function Write-Arquivo {
  param([string]$Caminho, [string]$Conteudo)
  if (Test-Path $Caminho) {
    $resp = Read-Host "  $Caminho já existe. Sobrescrever? (s/N)"
    if ($resp -ne 's') { Write-Host "  -> mantido"; return }
  }
  $utf8SemBom = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($Caminho, $Conteudo, $utf8SemBom)
  Write-Host "  + $Caminho"
}

# ---------------------------------------------------------------------------
# constantes.js
# ---------------------------------------------------------------------------
Write-Arquivo (Join-Path $js 'constantes.js') @'
/**
 * @fileoverview Constantes, paletas e catálogo de cenários do módulo 3D do NOC/CPD.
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
});
'@

# ---------------------------------------------------------------------------
# utils.js
# ---------------------------------------------------------------------------
Write-Arquivo (Join-Path $js 'utils.js') @'
/**
 * @fileoverview Utilitários puros do módulo 3D. Testáveis sem DOM/WebGL.
 */
import * as THREE from 'three';
import { COR, PALETA, RACK, UNIDADE_U, BASE_PRIMEIRO_U } from './constantes.js';

export function criarMaterial(cor, extra = {}) {
  return new THREE.MeshStandardMaterial({ color: cor, roughness: 0.85, metalness: 0.05, ...extra });
}

export function criarMaterialLed(cor, intensidade = 1.6) {
  return criarMaterial(cor, { emissive: cor, emissiveIntensity: intensidade, roughness: 0.5 });
}

export function pintarMaterial(material, cor) {
  if (!material) return;
  material.color?.set?.(cor);
  if (material.emissive) material.emissive.set(cor);
}

export function interpolarSuave(atual, alvo, velocidade, dt) {
  const passo = Math.min(1, Math.max(0, dt) * velocidade);
  return atual + (alvo - atual) * passo;
}

export function calcularYDoU(unidadeInicial, alturaEmU) {
  return BASE_PRIMEIRO_U + (unidadeInicial - 1) * UNIDADE_U + (alturaEmU * UNIDADE_U) / 2;
}

export function normalizarNumero(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (typeof valor === 'string' && valor.trim() !== '') {
    const parsed = Number(valor);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function normalizarNumeroLimitado(valor, min, max) {
  const n = normalizarNumero(valor);
  if (n === null) return null;
  if (min !== undefined && n < min) return min;
  if (max !== undefined && n > max) return max;
  return n;
}

export function normalizarFlagBinaria(valor, padrao = null) {
  if (valor === null || valor === undefined || valor === '') return padrao;
  if (typeof valor === 'boolean') return valor ? 1 : 0;
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return padrao;
    return valor !== 0 ? 1 : 0;
  }
  const texto = String(valor).trim().toLowerCase();
  if (['1','true','on','aberta','aberto','sim','yes','ativo'].includes(texto)) return 1;
  if (['0','false','off','fechada','fechado','nao','não','no','inativo'].includes(texto)) return 0;
  return padrao;
}

export function corEstadoServidor(srv, online) {
  if (!online) return COR.neutro;
  const estado = String(srv?.estado || 'ok').toLowerCase().trim();
  const cpu = normalizarNumero(srv?.cpu);
  if (['alerta','critico','crítico','erro','falha','error'].includes(estado)) return COR.alerta;
  if (cpu !== null && cpu >= RACK.cpuAlerta) return COR.alerta;
  if (['atencao','atenção','aviso','warn','warning'].includes(estado)) return COR.atencao;
  if (cpu !== null && cpu >= RACK.cpuAtencao) return COR.atencao;
  if (['offline','down','indisponivel','indisponível'].includes(estado)) return COR.neutro;
  return COR.ok;
}

export function mesclarDadosOperacionais(dados = {}) {
  const amb = dados && typeof dados.ambiente === 'object' && dados.ambiente !== null ? dados.ambiente : {};
  const energiaFlag = normalizarFlagBinaria(amb.energia, null);
  const aguaFlag = normalizarFlagBinaria(amb.agua, 0);
  const portaFlag = normalizarFlagBinaria(amb.porta, 0);
  const invasoesNum = normalizarNumero(amb.invasoes);
  const tempNum = normalizarNumero(amb.temperatura);
  const umidadeNum = normalizarNumeroLimitado(amb.umidade, 0, 100);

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
      umidade: umidadeNum,
    },
    servidores: servidoresNormalizados,
  };
}

export function criarTexturaCanvas(largura, altura, desenhar) {
  const canvas = document.createElement('canvas');
  canvas.width = largura; canvas.height = altura;
  const ctx = canvas.getContext('2d');
  if (ctx) desenhar(ctx, largura, altura);
  const textura = new THREE.CanvasTexture(canvas);
  textura.colorSpace = THREE.SRGBColorSpace;
  return textura;
}

export function redesenharTextura(textura, desenhar) {
  const canvas = textura?.image;
  const ctx = canvas?.getContext?.('2d');
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  desenhar(ctx, canvas.width, canvas.height);
  textura.needsUpdate = true;
}

export function criarVisor(largura, altura) {
  const textura = criarTexturaCanvas(largura, altura, (ctx, w, h) => {
    ctx.fillStyle = PALETA.visorFundo; ctx.fillRect(0, 0, w, h);
  });
  let assinaturaAnterior = '';
  return {
    textura,
    escrever([linha1, linha2, cor], destaqueGrande = false) {
      const assinatura = `${linha1}|${linha2}|${cor}|${destaqueGrande}`;
      if (assinatura === assinaturaAnterior) return;
      assinaturaAnterior = assinatura;
      redesenharTextura(textura, (ctx, w, h) => {
        ctx.fillStyle = PALETA.visorFundo; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = cor; ctx.textBaseline = 'middle';
        const peso = destaqueGrande ? 'bold ' : '';
        const tamPrincipal = Math.round(h * (destaqueGrande ? 0.42 : 0.32));
        const tamSecundario = Math.round(h * (destaqueGrande ? 0.24 : 0.32));
        ctx.font = `${peso}${tamPrincipal}px Consolas, monospace`;
        ctx.fillText(String(linha1 ?? ''), 10, h * (destaqueGrande ? 0.34 : 0.32));
        ctx.font = `${tamSecundario}px Consolas, monospace`;
        ctx.fillText(String(linha2 ?? ''), 10, h * (destaqueGrande ? 0.76 : 0.72));
      });
    },
  };
}

export function criarConstrutorBlocos(cena, materialContorno) {
  const cacheArestas = new Map();
  const chaveDe = (l, a, p) => `${l}|${a}|${p}`;
  function obterArestas(geometria, l, a, p) {
    const chave = chaveDe(l, a, p);
    let arestas = cacheArestas.get(chave);
    if (!arestas) { arestas = new THREE.EdgesGeometry(geometria); cacheArestas.set(chave, arestas); }
    return arestas;
  }
  function bloco(largura, altura, profundidade, material, x, y, z, pai = cena, comContorno = true) {
    const geometria = new THREE.BoxGeometry(largura, altura, profundidade);
    const mesh = new THREE.Mesh(geometria, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = true; mesh.receiveShadow = true;
    if (comContorno) mesh.add(new THREE.LineSegments(obterArestas(geometria, largura, altura, profundidade), materialContorno));
    pai.add(mesh);
    return mesh;
  }
  function pequeno(largura, altura, profundidade, material, x, y, z, pai = cena) {
    const mesh = bloco(largura, altura, profundidade, material, x, y, z, pai, false);
    mesh.castShadow = false;
    return mesh;
  }
  function limparCache() {
    for (const arestas of cacheArestas.values()) arestas.dispose?.();
    cacheArestas.clear();
  }
  return { bloco, pequeno, limparCache };
}
'@

Write-Host "`nEtapa 2 (parte A) concluída: constantes.js e utils.js." -ForegroundColor Green
Write-Host "Execute 02b para cena.js/main.js/HTML/CSS/config, ou continue se preferir editar manualmente." -ForegroundColor Yellow