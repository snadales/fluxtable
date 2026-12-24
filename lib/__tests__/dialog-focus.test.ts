import { describe, expect, it } from 'vitest';
import { nextFocusIndex, pickReturnTarget } from '@/lib/client/dialog-focus';

describe('foco del diálogo común', () => {
  it('da la vuelta con Tab y Mayús+Tab sin salir del diálogo', () => {
    expect(nextFocusIndex(2, 3, false)).toBe(0);
    expect(nextFocusIndex(0, 3, true)).toBe(2);
    expect(nextFocusIndex(-1, 3, false)).toBe(0);
    expect(nextFocusIndex(-1, 3, true)).toBe(2);
    expect(nextFocusIndex(0, 0, false)).toBe(-1);
  });

  it('devuelve el foco al último control que sigue disponible', () => {
    expect(pickReturnTarget(['barra', 'menu', 'opcion'], (item) => item !== 'opcion')).toBe('menu');
    expect(pickReturnTarget(['barra'], () => false)).toBeUndefined();
  });
});
