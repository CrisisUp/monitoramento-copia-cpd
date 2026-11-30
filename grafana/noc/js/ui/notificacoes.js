const TOAST_ID = 'noc-toast-container';
let timerOcultar = null;

function garantirToast(container) {
  if (!container) return null;
  let el = container.querySelector(`#${TOAST_ID}`);
  if (el) return el;

  el = document.createElement('div');
  el.id = TOAST_ID;
  el.className = 'noc-toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.hidden = true;
  container.appendChild(el);
  return el;
}

export function notificar(container, mensagem, { tipo = 'info', duracaoMs = 2800 } = {}) {
  const el = garantirToast(container);
  if (!el || !mensagem) return;

  if (timerOcultar) {
    clearTimeout(timerOcultar);
    timerOcultar = null;
  }

  el.textContent = String(mensagem);
  el.className = `noc-toast noc-toast--${tipo}`;
  el.hidden = false;

  timerOcultar = setTimeout(() => {
    el.hidden = true;
  }, duracaoMs);
}
