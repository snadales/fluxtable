import { describe, expect, it } from 'vitest';
import { actorLabel, authorFields, UNKNOWN_AUTHOR } from '@/lib/actor-label';

const at = '2026-01-02T03:04:05.000Z';

describe('actorLabel', () => {
  it('usa la marca de linaje antes que la columna', () => {
    expect(actorLabel({ actor: 'human', name: 'Ana', timestamp: at }, 'n8n:Flujo', '2025-01-01T00:00:00.000Z'))
      .toEqual({ name: 'Ana', type: 'Persona', at });
  });

  it('sin linaje usa la columna y la fecha del registro', () => {
    expect(actorLabel(undefined, 'n8n:Flujo', at)).toEqual({ name: 'Flujo', type: 'Integración', at });
    expect(actorLabel(undefined, 'claude:Asistente', at)).toEqual({ name: 'Asistente', type: 'Agente', at });
    expect(actorLabel(undefined, 'importado', at)).toEqual({ name: 'importado', at });
  });

  it('sin ningún dato no inventa autor ni hora', () => {
    expect(actorLabel(undefined, null)).toEqual({ name: UNKNOWN_AUTHOR, at: undefined });
    expect(authorFields({})).toEqual({
      actorLineage: {}, createdBy: undefined, updatedBy: undefined, createdAt: undefined, updatedAt: undefined,
    });
  });

  it('no muestra correos', () => {
    expect(actorLabel({ actor: 'human', name: 'ana@example.test' }, null, at))
      .toEqual({ name: 'ana', type: 'Persona', at });
    expect(actorLabel(undefined, 'human:ana@example.test').name).toBe('ana');
  });
});
