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
  function obterArestas(geometria, l, a, p) {
    const chave = `${l}|${a}|${p}`;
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
