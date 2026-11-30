/**
 * @fileoverview Gerenciador do badge de status do NOC 3D.
 * Isola o DOM do resto da integração — pode ser substituído por toast/notificação
 * sem tocar em `zabbix.js` ou `polling.js`.
 */

const ESTADO = Object.freeze({
  CONECTANDO: 'conectando',
  ONLINE: 'online',
  MOCK: 'mock',
  ERRO: 'erro',
});

let elementoBadge = null;
let estadoAtual = ESTADO.CONECTANDO;

/**
 * Vincula o elemento DOM do badge. Chamado uma vez no boot.
 * @param {HTMLElement | null} el
 */
export function vincularBadge(el) {
  elementoBadge = el ?? null;
}

/**
 * Aplica texto e classes visuais de estado ao badge.
 * @param {string} texto
 * @param {{ erro?: boolean, mock?: boolean }} [opcoes]
 */
function render(texto, { erro = false, mock = false } = {}) {
  if (!elementoBadge) return;
  elementoBadge.textContent = texto;
  elementoBadge.classList.toggle('erro', Boolean(erro));
  elementoBadge.classList.toggle('mock', Boolean(mock));
}

/**
 * Formata temperatura e estado da porta para exibição resumida.
 * @param {number | null | undefined} temp
 * @param {number | boolean | null | undefined} porta
 * @returns {{ txtTemp: string, txtPorta: string }}
 */
function formatarResumo(temp, porta) {
  const numTemp = typeof temp === 'number' ? temp : Number(temp);
  const txtTemp = Number.isFinite(numTemp) ? `${numTemp.toFixed(1)}°C` : '--';
  const portaAberta = porta === 1 || porta === true || porta === '1' || porta === 'aberta';
  const txtPorta = portaAberta ? 'porta aberta' : 'porta fechada';
  return { txtTemp, txtPorta };
}

/**
 * Transita para "conectando" (primeira carga ou reconexão).
 * @param {string} [texto='Conectando ao Zabbix...']
 */
export function statusConectando(texto = 'Conectando ao Zabbix...') {
  estadoAtual = ESTADO.CONECTANDO;
  render(texto, { erro: false, mock: false });
}

/**
 * Transita para "online" com dados reais do Zabbix.
 * @param {number | null | undefined} temp
 * @param {number | boolean | null | undefined} porta
 */
export function statusOnline(temp, porta) {
  estadoAtual = ESTADO.ONLINE;
  const { txtTemp, txtPorta } = formatarResumo(temp, porta);
  render(`Zabbix | ${txtTemp} | ${txtPorta}`, { erro: false, mock: false });
}

/**
 * Transita para "mock" quando os dados vêm do gerador simulado.
 * @param {number | null | undefined} temp
 * @param {number | boolean | null | undefined} porta
 */
export function statusMock(temp, porta) {
  estadoAtual = ESTADO.MOCK;
  const { txtTemp, txtPorta } = formatarResumo(temp, porta);
  render(`MOCK | ${txtTemp} | ${txtPorta}`, { erro: false, mock: true });
}

/**
 * Transita para "erro". `falhas` conta tentativas consecutivas para backoff visual.
 * @param {string} mensagem
 * @param {number} [falhas=1]
 */
export function statusErro(mensagem, falhas = 1) {
  estadoAtual = ESTADO.ERRO;
  const tentativas = Number.isFinite(falhas) && falhas > 0 ? Math.floor(falhas) : 1;
  const msgLimpa = typeof mensagem === 'string' && mensagem.trim() !== ''
    ? mensagem.trim()
    : 'Falha desconhecida';
  render(`Erro (${tentativas}): ${msgLimpa}`, { erro: true, mock: false });
}

/**
 * Retorna o estado atual do badge (útil para testes e inspeção).
 * @returns {string}
 */
export function obterEstadoStatus() {
  return estadoAtual;
}

export { ESTADO };