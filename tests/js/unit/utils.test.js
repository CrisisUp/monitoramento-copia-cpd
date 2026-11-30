import { describe, it, expect, vi } from 'vitest';

vi.mock('three', () => ({
  Vector3: class Vector3 {
    constructor(x = 0, y = 0, z = 0) {
      this.x = x;
      this.y = y;
      this.z = z;
    }
    normalize() {
      return this;
    }
  },
  MeshStandardMaterial: class MeshStandardMaterial {
    constructor(opts = {}) {
      Object.assign(this, opts);
    }
  },
}));

import {
  normalizarNumero,
  interpolarSuave,
  calcularYDoU,
} from '../../../grafana/noc/js/utils.js';

describe('normalizarNumero', () => {
  it('aceita número', () => expect(normalizarNumero(1)).toBe(1));
  it('rejeita NaN', () => expect(normalizarNumero(NaN)).toBeNull());
  it('rejeita string vazia', () => expect(normalizarNumero('')).toBeNull());
});

describe('interpolarSuave', () => {
  it('avança em direção ao alvo proporcionalmente a dt e velocidade', () => {
    expect(interpolarSuave(0, 10, 0.5, 1)).toBeCloseTo(5, 6);
  });

  it('limita o passo a 1 quando dt * velocidade ultrapassa 1', () => {
    expect(interpolarSuave(2, 10, 5, 1)).toBe(10);
  });

  it('trata dt negativo como 0', () => {
    expect(interpolarSuave(4, 10, 2, -0.5)).toBe(4);
  });
});

describe('calcularYDoU', () => {
  it('calcula posição central para unidade de 1U', () => {
    const y1 = calcularYDoU(1, 1);
    const y2 = calcularYDoU(2, 1);
    expect(y2).toBeGreaterThan(y1);
  });

  it('aumenta altura central quando alturaEmU cresce', () => {
    const y1u = calcularYDoU(1, 1);
    const y4u = calcularYDoU(1, 4);
    expect(y4u).toBeGreaterThan(y1u);
  });
});
