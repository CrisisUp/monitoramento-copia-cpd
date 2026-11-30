/**
 * @fileoverview Carregamento e validação opcional contra o schema do firmware.
 * Se o schema não estiver disponível (404, CORS, erro de parse), desabilita a
 * validação em vez de quebrar — schema é diagnóstico, não regra de negócio.
 */

/**
 * @param {{ url: string, logger?: { warn: Function, info: Function } }} config
 * @returns {Promise<{ validar: (dados: object) => boolean, disponivel: () => boolean }>}
 */
export async function carregarSchema({ url, logger = console }) {
  let schema = null;

  try {
    const r = await fetch(url);
    if (!r.ok) {
      logger.warn(`[NOC 3D] schema indisponível (HTTP ${r.status}); validação desabilitada.`);
      return { validar: () => true, disponivel: () => false };
    }
    schema = await r.json();
    logger.info('[NOC 3D] schema carregado.');
  } catch (e) {
    logger.warn('[NOC 3D] erro ao carregar schema:', e.message);
    return { validar: () => true, disponivel: () => false };
  }

  function validar(dados) {
  if (!schema) return true;
  if (!dados || typeof dados !== 'object') {
    logger.warn('[NOC 3D] payload inválido para validação de schema.');
    return false;
  }
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const campo of required) {
    if (!(campo in dados)) {
      logger.warn('[NOC 3D] campo faltando no payload:', campo);
      return false;
    }
  }
  return true;
}

  return { validar, disponivel: () => schema !== null };
}
