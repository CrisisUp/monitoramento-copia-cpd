const PAINEL_ID = 'noc-painel-manutencao';

function garantirContainer(container) {
  if (!container) return null;
  let el = container.querySelector(`#${PAINEL_ID}`);
  if (el) return el;

  el = document.createElement('aside');
  el.id = PAINEL_ID;
  el.className = 'noc-painel-manutencao';
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  container.appendChild(el);
  return el;
}

function escaparTexto(valor) {
  return String(valor ?? '');
}

export function renderizarPainelManutencao(container, estado) {
  const painel = garantirContainer(container);
  if (!painel) return;

  const ativa = Boolean(estado?.ativa);
  if (!ativa) {
    painel.hidden = true;
    painel.replaceChildren();
    return;
  }

  const titulo = document.createElement('div');
  titulo.className = 'noc-manut-titulo';
  titulo.textContent = `MANUTENÇÃO ATIVA${estado.cenario ? ` · ${escaparTexto(estado.cenario)}` : ''}`;

  const desc = document.createElement('div');
  desc.className = 'noc-manut-desc';
  desc.textContent = escaparTexto(estado.descricao || 'Janela de manutenção em andamento');

  painel.replaceChildren(titulo, desc);

  if (estado.iniciadoEm) {
    const hora = new Date(estado.iniciadoEm);
    if (!Number.isNaN(hora.getTime())) {
      const meta = document.createElement('div');
      meta.className = 'noc-manut-meta';
      meta.textContent = `Início: ${hora.toLocaleTimeString('pt-BR')}`;
      painel.appendChild(meta);
    }
  }

  painel.hidden = false;
}
