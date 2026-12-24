// Autor de un registro tal como consta; lo que no se sabe se dice.

export type ActorStamp = { actor?: string; name?: string; timestamp?: string };
export type ActorType = 'Persona' | 'Integración' | 'Agente';
export type ActorLabel = { name: string; type?: ActorType; at?: string };

export const UNKNOWN_AUTHOR = 'Sin registro de autor';

const types: Record<string, ActorType> = {
  human: 'Persona', n8n: 'Integración', external_script: 'Integración', system: 'Integración',
  antigravity: 'Agente', claude: 'Agente',
};

// Nunca se muestra un correo: a falta de nombre queda lo anterior a la arroba.
const shown = (name: string) => name.replace(/@[^\s@]+$/, '');

/**
 * Orden de lectura: la marca de linaje; si falta, la columna `created_by`/`updated_by`
 * (formato `cliente:nombre`); si no hay ninguna, sin registro.
 */
export function actorLabel(stamp: ActorStamp | undefined, stored?: string | null, at?: string): ActorLabel {
  if (stamp?.name) return { name: shown(stamp.name), type: types[stamp.actor ?? ''], at: stamp.timestamp ?? at };
  if (!stored) return { name: UNKNOWN_AUTHOR, at };
  const [, client, name] = /^([a-z0-9_]+):(.+)$/.exec(stored) ?? [];
  return types[client] ? { name: shown(name), type: types[client], at } : { name: shown(stored), at };
}

/** Campos de autoría que entrega la API, con los nombres de la fila en pantalla. */
export function authorFields(server: Record<string, any>) {
  return {
    actorLineage: server._actor_lineage ?? {},
    createdBy: server._created_by ?? undefined,
    updatedBy: server._updated_by ?? undefined,
    createdAt: server._created_at ?? undefined,
    updatedAt: server._updated_at ?? undefined,
  };
}
