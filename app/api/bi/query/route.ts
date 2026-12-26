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
import { hasRole } from '@/lib/auth/database-access';
import { cardRelationInWorkspace, denyRelation } from '@/lib/auth/relation-access';
import { bindQuery, isRelationName, localRelation, validCardQuery, validQueryStructure, validSubqueryStructure } from '@/lib/bi/analytics/query-policy';
import { parseStoredSubquery } from '@/lib/bi/analytics/stored-subquery';
import { MAX_ROWS, runStoredSubquery, subqueryColumns, subqueryWithinWorkspace } from '@/lib/bi/analytics/stored-subquery-runner';
import { actorOf, authorizeCard, forbidden, workspaceIdsFor } from '@/lib/auth/dashboard-access';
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

    // snadales/fluxtable#54 y #120: quien no edita el workspace de la tarjeta no define consultas.
    // Solo ejecuta la guardada en una tarjeta que puede ver, sumando rango de fechas y filtros.
    const isSuperadmin = !actor.isApiToken && actor.role === 'superadmin';
    let storedQuery = false;
    if (actor.role === 'shared' && (!body.cardId || body.rawSql)) {
      return NextResponse.json(
        { error: 'FORBIDDEN', message: 'Los invitados solo pueden consultar tarjetas de dashboards compartidos' },
        { status: 403 }
      );
    }
    // #191: el origen SQL de una tarjeta se toma siempre de la base, también para editores y superadmin.
    let storedSource: string | null = null;
    let cardWorkspaceId: string | undefined;
    const clientSendsSql = body.queryConfig?.tableOrView !== undefined && !isRelationName(body.queryConfig.tableOrView);
    if (body.cardId && (!isSuperadmin || clientSendsSql)) {
      const access = await authorizeCard(actor, String(body.cardId), 'view');
      if (!access.ok) return access.response;
      // Se comprueba también al ejecutar: que esté guardada no la hace confiable.
      if (!validCardQuery(access.card.queryConfigJson)) {
        return NextResponse.json({ error: 'INVALID_QUERY_CONFIG' }, { status: 400 });
      }
      cardWorkspaceId = access.workspaceId;
      if (!access.workspaceRole || !hasRole(access.workspaceRole, 'editor')) {
        storedQuery = true;
        body.sourceType = access.card.sourceType || 'local_baserow';
        body.queryConfig = mergeSharedQueryConfig(access.card.queryConfigJson as any, body.queryConfig);
        delete body.params;
        if (actor.isApiToken && body.sourceType !== 'local_baserow' && actor.permissions?.tables !== 'all') {
          return forbidden('El token no alcanza esta fuente de datos');
        }
      }
      const storedConfig = access.card.queryConfigJson;
      const table = storedConfig.tableOrView;
      if (table && !isRelationName(table) && (body.queryConfig || storedQuery)) {
        if (!storedQuery) body.queryConfig = mergeSharedQueryConfig(storedConfig, body.queryConfig);
        body.sourceType = access.card.sourceType || 'local_baserow';
        storedSource = table;
      }
    }
    if (!body.cardId && !isSuperadmin) {
      // Consultas libres fuera de las tablas propias: exigen poder editar algún workspace.
      const table = body.queryConfig?.tableOrView;
      const ownView = (body.sourceType || 'local_baserow') === 'local_baserow'
        && typeof table === 'string' && localRelation(table)?.namespace === 'bi_views';
      const allowed = ownView || (actor.isApiToken
        ? actor.permissions?.tables === 'all'
        : (await workspaceIdsFor(actor, 'editor')).length > 0);
      if (!allowed) return forbidden('No tienes permiso para consultar esta fuente de datos');
    }

    const sourceType: BiSourceType = body.sourceType || 'local_baserow';
    const useCache: boolean = body.useCache !== false;
    const cacheTtlMs: number = body.cacheTtlMs || 60 * 1000;

    let targetSql = '';
    let targetParams: any[] = [];
    let runsStoredSubquery = false;

    if (body.queryConfig) {
      const subquery = storedSource && sourceType === 'local_baserow' ? parseStoredSubquery(storedSource) : null;
      if (subquery ? !validSubqueryStructure(body.queryConfig) : !validQueryStructure(body.queryConfig)) {
        return NextResponse.json({ error: 'INVALID_QUERY_CONFIG' }, { status: 400 });
      }
      let queryConfig = body.queryConfig;
      if (subquery) {
        if (!cardWorkspaceId || !(await subqueryWithinWorkspace(subquery, cardWorkspaceId))) {
          return forbidden('La consulta guardada usa datos fuera del workspace de la tarjeta');
        }
        if (actor.isApiToken) {
          for (const name of subquery.views) {
            const denied = await denyRelation(auth.user, { namespace: 'bi_views', name });
            if (denied) return denied;
          }
        }
        if (usesSystemFields(queryConfig)) {
          queryConfig = resolveSystemFields(queryConfig, await subqueryColumns(queryConfig.tableOrView));
        }
        const limit = Number(queryConfig.limit);
        queryConfig = { ...queryConfig, limit: limit > 0 && limit <= MAX_ROWS ? Math.ceil(limit) : MAX_ROWS + 1 };
        runsStoredSubquery = true;
      } else if (sourceType === 'local_baserow') {
        const relation = localRelation(body.queryConfig.tableOrView);
        if (!relation) return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403 });
        // El dashboard autoriza a leer los datos de su workspace, no los de otro.
        if (storedQuery && !(await cardRelationInWorkspace(relation, cardWorkspaceId))) {
          return forbidden('La consulta guardada usa datos fuera del workspace de la tarjeta');
        }
        // Quien usa la consulta guardada sin ser token ya quedó autorizado por el dashboard.
        if (!storedQuery || actor.isApiToken) {
          const denied = await denyRelation(auth.user, relation);
          if (denied) return denied;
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

    // 0. Blindaje Defensivo Global: Solo lectura estricta para todo tipo de fuente. Una subconsulta guardada
    // ya pasó una lista de lo permitido y corre en una transacción de solo lectura: ahí `replace(…)` o un
    // literal 'create' son legítimos (#191).
    const forbiddenMutation = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|EXEC|CREATE|REPLACE)\b/i;
    if (!runsStoredSubquery && forbiddenMutation.test(targetSql)) {
      return NextResponse.json(
        { error: 'FORBIDDEN_MUTATION', message: 'CONSULTA_BLOQUEADA: Solo se permiten consultas SELECT de lectura analítica' },
        { status: 403 }
      );
    }

    // Los datos conservan el identificador (filtros cruzados); las etiquetas viajan aparte.
    const labels = sourceType === 'local_baserow' && body.queryConfig && !runsStoredSubquery ? await dimensionLabels(body.queryConfig) : undefined;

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
            ...(cached.truncated ? { truncated: true } : {}),
            source: sourceType,
          },
        });
      }
    }

    // 2. Ejecución
    const start = Date.now();
    let rows: any[] = [];
    let columns: string[] = [];
    let truncated = false;

    if (sourceType === 'local_baserow') {
      const statement = bindQuery(targetSql, targetParams);
      const result = runsStoredSubquery ? await runStoredSubquery(statement) : await db.execute(statement);
      rows = result.rows;
      if (runsStoredSubquery && rows.length > MAX_ROWS) {
        rows = rows.slice(0, MAX_ROWS);
        truncated = true;
      }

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
      biCacheManager.set(cacheKey, { data: rows, columns, durationMs, truncated }, cacheTtlMs);
    }

    return NextResponse.json({
      data: rows,
      columns,
      labels,
      meta: {
        durationMs,
        cached: false,
        rowCount: rows.length,
        ...(truncated ? { truncated } : {}),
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
