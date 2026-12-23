import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { NextRequest, NextResponse } from 'next/server';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { authorizeTable, isUuid } from '@/lib/auth/database-access';
import { decidedTextFields, selectLabel } from '@/lib/record-policy';

const notFound = () => NextResponse.json({ error: 'ERROR_RECORD_NOT_FOUND' }, { status: 404 });

/**
 * Quién decidió los campos protegidos de un registro, según la auditoría. Legible con un token con
 * acceso a la tabla; no expone la auditoría completa, textos ni correos. `vigente` solo es true si el
 * último cambio lo hizo una sesión humana y el texto no cambió después.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ tableId: string; rowId: string }> }
) {
  try {
    const { tableId: rawTableId, rowId } = await params;
    const access = await authorizeTable(req, rawTableId);
    if (!access.authenticated) return access.response;
    const { tableId } = access;
    if (!isUuid(rowId)) return notFound();

    // Una sola foto: el valor actual, los campos y la auditoría tienen que corresponder entre sí.
    const snapshot = await db.transaction(async (tx) => {
      const [record] = await tx.select().from(schema.records)
        .where(and(eq(schema.records.id, rowId), eq(schema.records.tableId, tableId), isNull(schema.records.deletedAt)));
      if (!record) return null;
      const fields = await tx.select().from(schema.fields)
        .where(and(eq(schema.fields.tableId, tableId), isNull(schema.fields.deletedAt)));
      const logs = await tx.select().from(schema.auditLogs)
        .where(and(eq(schema.auditLogs.recordId, rowId), eq(schema.auditLogs.tableId, tableId)))
        .orderBy(asc(schema.auditLogs.createdAt));
      return { record, fields, logs };
    }, { isolationLevel: 'repeatable read' });
    if (!snapshot) return notFound();
    const { record, fields, logs } = snapshot;

    const textFields = fields.filter((field) => decidedTextFields.includes(field.name));
    // Ante nombres repetidos o valores que no son texto no se puede afirmar qué se aprobó.
    let textsOk = new Set(textFields.map((field) => field.name)).size === textFields.length;
    const textos: Record<string, { sha256: string | null }> = {};
    for (const field of textFields) {
      const value = record.data[field.id] ?? '';
      if (typeof value !== 'string') { textsOk = false; continue; }
      textos[field.name] = { sha256: value ? createHash('sha256').update(value).digest('hex') : null };
      // Una escritura sin auditoría dejaría el valor actual distinto del último registrado.
      const last = logs.findLast((log) => log.changedFields && Object.hasOwn(log.changedFields, field.id));
      if (last && !isDeepStrictEqual(last.changedFields![field.id].new ?? '', value)) textsOk = false;
    }

    const decisions = fields.filter((field) => field.protegido?.actor === 'user').map((field) => {
      const value = selectLabel(field, record.data[field.id]) ?? null;
      const changes = logs.filter((log) => log.changedFields && Object.hasOwn(log.changedFields, field.id));
      const at = changes.at(-1)?.createdAt.getTime();
      const latest = changes.filter((log) => log.createdAt.getTime() === at);
      const [decision] = latest;
      const single = latest.length === 1;
      const changedSince = single && logs.some((log) => log.id !== decision.id && log.createdAt.getTime() >= at! &&
        (log.action === 'delete' || log.action === 'restore' ||
          textFields.some((text) => log.changedFields && Object.hasOwn(log.changedFields, text.id))));
      return {
        fieldId: field.id,
        field: field.name,
        value,
        actorType: single ? decision.actorType : null,
        actorId: single ? decision.actorId : null,
        decidedAt: single ? decision.createdAt.toISOString() : null,
        vigente: single && textsOk && !changedSince && decision.actorType === 'user' &&
          (decision.action === 'create' || decision.action === 'update') &&
          field.protegido!.valores.includes(String(value)) &&
          selectLabel(field, decision.changedFields![field.id].new) === value,
      };
    });

    return NextResponse.json({ recordId: record.id, version: record.version, decisions, textos });
  } catch (err) {
    console.error('Error leyendo decisiones:', err);
    return NextResponse.json({ error: 'Error interno' }, { status: 500 });
  }
}
