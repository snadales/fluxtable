import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/auth-guard';
import { BiQueryBuilder, BiQueryConfig } from '@/lib/bi/analytics/query-builder';
import { biCacheManager } from '@/lib/bi/analytics/cache-manager';
import { biPoolManager, BiSourceType } from '@/lib/bi/connectors/pool-manager';
import { db } from '@/db';
import { sql } from 'drizzle-orm';
import { fields, tables } from '@/db/schema';
import { and, eq, isNull } from 'drizzle-orm';
import { optionLabels } from '@/lib/bi/option-labels';
import { BiViewsGenerator } from '@/lib/bi/generators/views-generator';
import { tableAccess } from '@/lib/auth/database-access';
import { bindQuery, localRelation, validQueryStructure } from '@/lib/bi/analytics/query-policy';
import { actorOf, authorizeCard } from '@/lib/auth/dashboard-access';
import { mergeSharedQueryConfig } from '@/lib/auth/dashboard-permissions';
import { resolveSystemFields, usesSystemFields } from '@/lib/bi/system-fields';

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.authenticated) {
    return auth.response;
  }

  try {
    const body = await req.json();
    const actor = actorOf(auth.user);

    if (body.rawSql !== undefined && (actor.isApiToken || actor.role !== 'superadmin')) {
      return NextResponse.json({ error: 'FORBIDDEN', message: 'Solo un superadmin puede enviar SQL' }, { status: 403 });
    }

    // #54: un invitado no envía SQL ni consultas libres. Solo ejecuta la consulta guardada de una
    // tarjeta de un dashboard que puede ver; el cliente aporta rango de fechas y filtros.
    if (actor.role === 'shared') {
      if (!body.cardId || body.rawSql) {
        return NextResponse.json(
          { error: 'FORBIDDEN', message: 'Los invitados solo pueden consultar tarjetas de dashboards compartidos' },
          { status: 403 }
        );
      }
      const access = await authorizeCard(actor, String(body.cardId), 'view');
      if (!access.ok) return access.response;
      body.sourceType = access.card.sourceType || 'local_baserow';
      body.queryConfig = mergeSharedQueryConfig(access.card.queryConfigJson as any, body.queryConfig);
      delete body.params;
    }

    const sourceType: BiSourceType = body.sourceType || 'local_baserow';
    const useCache: boolean = body.useCache !== false;
    const cacheTtlMs: number = body.cacheTtlMs || 60 * 1000;

    let targetSql = '';
    let targetParams: any[] = [];

    if (body.queryConfig) {
      if (!validQueryStructure(body.queryConfig)) {
        return NextResponse.json({ error: 'INVALID_QUERY_CONFIG' }, { status: 400 });
      }
      let queryConfig = body.queryConfig;
      if (sourceType === 'local_baserow') {
        const relation = localRelation(body.queryConfig.tableOrView);
        if (!relation) return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
        // Las vistas generadas llevan los ocho primeros dígitos del UUID. Los invitados
        // ya están limitados a la tarjeta autorizada por los permisos de dashboard.
        if (relation.namespace === 'bi_views' && actor.role !== 'shared' && actor.role !== 'superadmin') {
          const prefix = /^tbl_.+_([a-f0-9]{8})$/.exec(relation.name)?.[1];
          if (!prefix) return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
          const matches = await db.select({ id: tables.id }).from(tables)
            .where(sql`left(${tables.id}::text, 8) = ${prefix}`).limit(2);
          if (matches.length !== 1) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
          const access = await tableAccess(auth.user, matches[0].id, 'viewer');
          if (!access.authenticated) return access.response;
        }
        if (usesSystemFields(queryConfig)) {
          const { rows: found } = await db.execute(sql`SELECT column_name FROM information_schema.columns
            WHERE table_schema = ${relation.namespace} AND table_name = ${relation.name}`);
          queryConfig = resolveSystemFields(queryConfig, new Set(found.map(c => String(c.column_name))));
        }
      }
      const built = BiQueryBuilder.buildQuery(queryConfig as BiQueryConfig);
      targetSql = built.sql;
      targetParams = built.params;
    } else if (body.rawSql) {
      targetSql = body.rawSql.trim();
      targetParams = body.params || [];
    } else {
      return NextResponse.json(
        { error: 'BAD_REQUEST', message: 'Se requiere queryConfig o rawSql' },
        { status: 400 }
      );
    }

    // 0. Blindaje Defensivo Global: Solo lectura estricta para todo tipo de fuente
    const forbiddenMutation = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|EXEC|CREATE|REPLACE)\b/i;
    if (forbiddenMutation.test(targetSql)) {
      return NextResponse.json(
        { error: 'FORBIDDEN_MUTATION', message: 'CONSULTA_BLOQUEADA: Solo se permiten consultas SELECT de lectura analítica' },
        { status: 403 }
      );
    }

    // Los datos conservan el identificador (filtros cruzados); las etiquetas viajan aparte.
    const labels = sourceType === 'local_baserow' && body.queryConfig ? await dimensionLabels(body.queryConfig) : undefined;

    // 1. Revisar Caché
    const cacheKey = biCacheManager.generateKey(sourceType, targetSql, targetParams, body.filters);
    if (useCache) {
      const cached = biCacheManager.get(cacheKey);
      if (cached) {
        return NextResponse.json({
          data: cached.data,
          columns: cached.columns,
          labels,
          meta: {
            durationMs: 1,
            cached: true,
            rowCount: cached.data.length,
            source: sourceType,
          },
        });
      }
    }

    // 2. Ejecución
    const start = Date.now();
    let rows: any[] = [];
    let columns: string[] = [];

    if (sourceType === 'local_baserow') {
      const result = await db.execute(bindQuery(targetSql, targetParams));
      rows = result.rows;

      if (rows.length > 0) {
        columns = Object.keys(rows[0]);
      }
    } else {
      const res = await biPoolManager.executeQuery(sourceType, targetSql, targetParams);
      rows = res.rows;
      if (rows.length > 0) {
        columns = Object.keys(rows[0]);
      }
    }

    const durationMs = Date.now() - start;

    // 3. Guardar en Caché
    if (useCache) {
      biCacheManager.set(cacheKey, { data: rows, columns, durationMs }, cacheTtlMs);
    }

    return NextResponse.json({
      data: rows,
      columns,
      labels,
      meta: {
        durationMs,
        cached: false,
        rowCount: rows.length,
        source: sourceType,
      },
    });
  } catch (err) {
    return queryError(err);
  }
}

async function dimensionLabels(config: { tableOrView: string } & Parameters<typeof optionLabels>[1]) {
  const relation = localRelation(config.tableOrView);
  const prefix = relation?.namespace === 'bi_views' ? /^tbl_.+_([a-f0-9]{8})$/.exec(relation.name)?.[1] : undefined;
  if (!prefix) return undefined;
  const found = await db.select({ id: tables.id, name: tables.name }).from(tables)
    .where(sql`left(${tables.id}::text, 8) = ${prefix}`);
  const table = found.find(t => BiViewsGenerator.viewName(t.id, t.name) === relation!.name);
  if (!table) return undefined;
  const columns = await db.select().from(fields).where(and(eq(fields.tableId, table.id), isNull(fields.deletedAt)));
  return optionLabels(columns, config, name => BiViewsGenerator.sanitizeIdentifier(name));
}

// El detalle (SQL, mensaje de la base) queda solo en el registro del servidor.
function queryError(err: unknown) {
  const error = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  // 42703 = undefined_column en PostgreSQL; Drizzle deja el error original en `cause`.
  if ((error.cause?.code ?? error.code) === '42703') {
    const found = /column (?:"([^"]+)"|(\S+)) does not exist/.exec(error.cause?.message ?? error.message ?? '');
    const field = found?.[1] ?? found?.[2];
    if (field) {
      return NextResponse.json(
        { error: 'UNKNOWN_FIELD', field, message: `El campo «${field}» no existe en la fuente de datos` },
        { status: 400 }
      );
    }
  }
  const requestId = randomUUID();
  console.error(`[bi/query] ${requestId}`, err);
  return NextResponse.json(
    { error: 'QUERY_EXECUTION_ERROR', message: `No se pudo ejecutar la consulta (solicitud ${requestId})`, requestId },
    { status: 500 }
  );
}
