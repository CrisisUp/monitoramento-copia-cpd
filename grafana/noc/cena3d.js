/**
 * @fileoverview Ponte de compatibilidade.
 * O HTML importa './cena3d.js'; o código real vive em './js/cena.js'.
 * Assim, o refactor pode evoluir sem tocar no HTML.
 */
export { criarCena } from './js/cena.js';
