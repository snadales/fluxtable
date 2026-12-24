import { describe, it, expect } from 'vitest';
import { resolveSystemFields } from '../system-fields';

describe('resolveSystemFields', () => {
  it('respeta un campo propio llamado created_at', () => {
    const config = { dateRange: { field: 'created_at' } };
    expect(resolveSystemFields(config, new Set(['created_at', 'row_created_at']))).toEqual(config);
  });

  it('en una tabla sin prefijo usa created_at para el filtro del dashboard', () => {
    expect(resolveSystemFields({ dateRange: { field: 'row_created_at' } }, new Set(['created_at'])))
      .toEqual({ dateRange: { field: 'created_at' } });
  });

  it('no traduce un orden que apunta a un alias ni modifica la configuración recibida', () => {
    const config = { metrics: [{ field: 'x', alias: 'created_at' }], sort: [{ field: 'created_at' }] };
    const next = resolveSystemFields(config, new Set(['x', 'row_created_at']));
    expect(next.sort).toEqual([{ field: 'created_at' }]);
    expect(config.metrics[0]).toEqual({ field: 'x', alias: 'created_at' });
  });
});
