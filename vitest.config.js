import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Em produção, o import map do noc3d.html resolve "three" para o vendor local.
// Nos testes, o mesmo alias é necessário para o Vite resolver o módulo
// (os testes que não precisam de WebGL ainda podem usar vi.mock('three')).
export default defineConfig({
  resolve: {
    alias: {
      three: fileURLToPath(new URL('./grafana/noc/vendor/three.module.min.js', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'jsdom',
  },
});
