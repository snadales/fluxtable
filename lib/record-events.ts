import { db, schema } from '@/db';
import type { ResolvedActor } from '@/lib/audit/audit-helper';
import { changedRecordFields } from '@/lib/record-policy';
import { triggerTableWebhooks, type WebhookEventType } from '@/lib/webhook-dispatcher';

type Row = typeof schema.records.$inferSelect;
type Field = typeof schema.fields.$inferSelect;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type RowChange = { before?: Row; after?: Row };

export function presentRow(row: Row, fields: Field[], names: boolean, lineage = false, content = true) {
  const fieldNames = new Map(fields.map((field) => [field.id, field.name]));
  return {
    ...Object.fromEntries(Object.entries(row.data).map(([id, value]) => [names ? fieldNames.get(id) ?? id : id, value])),
    id: row.id,
    order: `${row.order}.00000000000000000000`,
    _version: row.version,
    // La autoría va en las respuestas de la API, no en los avisos ni en los enlaces públicos.
    ...(content && {
      _content: row.content ?? null,
      _created_by: row.createdBy,
      _updated_by: row.updatedBy,
      _created_at: row.createdAt,
      _updated_at: row.updatedAt,
    }),
    ...(lineage && { _actor_lineage: row.actorLineage ?? {} }),
  };
}

export async function recordEvents(
  tx: Transaction,
  access: { tableId: string; workspaceId: string; actor: ResolvedActor },
  event: WebhookEventType,
  rows: RowChange[],
  fields: Field[],
  names: boolean,
) {
  if (!rows.length) return;
  const { tableId, workspaceId, actor } = access;
  const action: typeof schema.auditLogs.$inferInsert.action = event === 'rows.created' ? 'create' : event === 'rows.updated' ? 'update' : 'delete';
  const changedNames = new Set<string>();
  await tx.insert(schema.auditLogs).values(rows.map(({ before, after }) => {
    const row = after ?? before!;
    const changedFields = changedRecordFields(before?.data ?? {}, after?.data ?? {});
    for (const id of Object.keys(changedFields)) {
      changedNames.add(fields.find((field) => field.id === id)?.name ?? id);
    }
    // Las notas quedan en la auditoría, pero no en los avisos a terceros.
    if (after && (before?.content ?? null) !== (after.content ?? null)) {
      changedFields.content = { old: before?.content ?? null, new: after.content };
    }
    return { workspaceId, tableId, recordId: row.id, action, actorType: actor.actorType,
      actorId: actor.actorId, actorEmail: actor.actorEmail, changedFields };
  }));
  await triggerTableWebhooks(tableId, event, rows.map(({ before, after }) =>
    after ? presentRow(after, fields, names, true, false) : { id: before!.id }
  ), {
    actor: { type: actor.actorType, id: actor.actorId },
    changed_fields: [...changedNames],
    old: rows.flatMap(({ before }) => before ? [presentRow(before, fields, names, false, false)] : []),
  }, tx);
}
