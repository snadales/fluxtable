import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDate } from '../formatters';
import { evaluateFormula } from '../formula';

// Chile 2026: el horario de verano termina el 5 de abril y vuelve el 6 de septiembre.
// Cada bloque fija su zona, así el resultado no depende de la zona de la máquina.
afterEach(() => { vi.unstubAllEnvs(); });

const conHora = (iso: string) => formatDate(iso, 'DD/MM/YYYY', true);

describe.each(['America/Santiago', 'UTC'])('fechas sin hora en %s', (zona) => {
  it('no se corren de día', () => {
    vi.stubEnv('TZ', zona);
    for (const fecha of ['2026-04-04', '2026-04-05', '2026-09-05', '2026-09-06']) {
      expect(formatDate(fecha, 'YYYY-MM-DD')).toBe(fecha);
    }
  });

  it.each([
    ['2026-04-04', 1, '2026-04-05'],
    ['2026-04-05', 1, '2026-04-06'],
    ['2026-09-05', 1, '2026-09-06'],
    ['2026-09-06', -1, '2026-09-05'],
    ['2026-01-01', 180, '2026-06-30'],
    ['2026-06-30', 90, '2026-09-28'],
  ])('DATE_ADD(%s, %i) da %s al cruzar un cambio de hora', (desde, dias, esperado) => {
    vi.stubEnv('TZ', zona);
    expect(evaluateFormula(`DATE_ADD("${desde}", ${dias}, "day")`, {}).value).toBe(esperado);
  });
});

describe('hora local de Chile en los cambios de hora', () => {
  it.each([
    ['2026-04-05T02:59:00Z', '04/04/2026 23:59'],
    ['2026-04-05T03:00:00Z', '04/04/2026 23:00'],
    ['2026-09-06T03:59:00Z', '05/09/2026 23:59'],
    ['2026-09-06T04:00:00Z', '06/09/2026 01:00'],
  ])('%s se muestra como %s', (iso, esperado) => {
    vi.stubEnv('TZ', 'America/Santiago');
    expect(conHora(iso)).toBe(esperado);
  });
});

describe('hora en UTC', () => {
  it('no aplica cambios de hora', () => {
    vi.stubEnv('TZ', 'UTC');
    expect(conHora('2026-09-06T04:00:00Z')).toBe('06/09/2026 04:00');
  });
});
