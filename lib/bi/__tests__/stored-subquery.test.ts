import { describe, it, expect } from 'vitest';
import { parseStoredSubquery } from '@/lib/bi/analytics/stored-subquery';
import { validQueryStructure, validSubqueryStructure } from '@/lib/bi/analytics/query-policy';

const V = 'bi_views.tbl_ventas_aaaaaaaa';
const wrap = (inner: string) => `(SELECT ${inner} FROM ${V} v) AS s`;

describe('parseStoredSubquery: formas admitidas (#191)', () => {
  it.each([
    ['simple', `(SELECT v.fecha AS created_at, v.monto FROM ${V} v) AS s`],
    ['agregados y fechas', `(SELECT to_char(v.fecha::date, 'YYYY-MM') AS mes, round(sum(v.monto)::numeric, 1) AS total FROM ${V} v GROUP BY 1) AS s`],
    ['ventana', `(SELECT row_number() OVER (PARTITION BY v.canal ORDER BY v.fecha DESC) AS n FROM ${V} v) AS s`],
    ['lateral con lista de columnas', `(SELECT g.g_d FROM ${V} v CROSS JOIN LATERAL (VALUES (v.a), (v.b)) AS g(g_d)) AS s`],
    ['unión, exists e in', `(SELECT v.a FROM ${V} v WHERE v.c IN ('x','y') UNION ALL SELECT l.a FROM bi_views.tbl_pagos_bbbbbbbb l WHERE EXISTS (SELECT 1 FROM ${V} z WHERE z.a IS NOT DISTINCT FROM l.a)) AS s`],
    ['nombres no ASCII y $ en alias', `(SELECT v.campaña, v.monto AS "Venta ($ CLP)" FROM ${V} v WHERE v.periodo ~ '^[0-9]{4}$') AS s`],
    ['texto con palabras y signos', wrap(`coalesce(v.a, 'it''s; -- /* pg_sleep(1) public.users') AS a`)],
  ])('%s', (_name, text) => expect(parseStoredSubquery(text)).not.toBeNull());

  it('informa vistas y calificadores', () => {
    expect(parseStoredSubquery(wrap('v.a'))).toEqual({ views: ['tbl_ventas_aaaaaaaa'], qualifiers: ['v'] });
  });
});

describe('parseStoredSubquery: rechazos', () => {
  it.each([
    ['no es subconsulta', V],
    ['no es texto', { a: 1 }],
    ['segunda sentencia', `${wrap('v.a')}; SELECT 1`],
    ['otra fuente detrás', `${wrap('v.a')}, public.users`],
    ['cierre anticipado', `(SELECT 1 FROM ${V}) AS s WHERE (1=1) `],
    ['sin alias', `(SELECT v.a FROM ${V} v)`],
    ['paréntesis abierto', `(SELECT (v.a FROM ${V} v) AS s`],
    ['no empieza en select', `(DELETE FROM ${V}) AS s`],
    ['sin vistas', '(SELECT 1 AS a) AS s'],
    ['comentario de línea', wrap('v.a --x\n')],
    ['comentario de bloque', wrap('v.a /* x */')],
    ['tabla interna', `(SELECT u.email FROM public.users u, ${V} v) AS s`],
    ['tabla interna entre comillas', `(SELECT u.email FROM "public"."users" u, ${V} v) AS s`],
    ['catálogo', `(SELECT 1 FROM pg_catalog.pg_authid, ${V} v) AS s`],
    ['information_schema', `(SELECT 1 FROM information_schema.tables, ${V} v) AS s`],
    ['función del servidor', wrap('pg_sleep(1)')],
    ['ejecutar SQL', wrap(`query_to_xml('select 1', true, true, '')`)],
    ['configuración', wrap(`current_setting('x')`)],
    ['función entre comillas', wrap('"sum"(v.a)')],
    ['función calificada', wrap('v.sum(v.a)')],
    ['función como tabla', `(SELECT 1 FROM ${V} v, lateral generate_series(1, 9)) AS s`],
    ['SELECT INTO', `(SELECT v.a INTO copia FROM ${V} v) AS s`],
    ['literal E', wrap(`E'a\\'b'`)],
    ['literal U&', wrap(`U&"\\0070" `)],
    ['dólar', wrap('$$x$$')],
    ['parámetro en literal', wrap(`'$1'`)],
    ['comilla sin cerrar', wrap(`'x`)],
    ['nombre que PostgreSQL recorta', `(SELECT 1 FROM bi_views.tbl_${'x'.repeat(60)}_aaaaaaaa v) AS s`],
  ])('%s', (_name, text) => expect(parseStoredSubquery(text)).toBeNull());
});

describe('estructura de la consulta', () => {
  const metrics = (alias: string) => ({ metrics: [{ field: 'monto', aggregation: 'sum', alias }] });
  it('admite $ en un alias, pero no la forma de un parámetro', () => {
    expect(validQueryStructure({ tableOrView: V, ...metrics('Venta ($ CLP)') })).toBe(true);
    expect(validQueryStructure({ tableOrView: V, ...metrics('Venta $1') })).toBe(false);
    expect(validQueryStructure({ tableOrView: V, ...metrics('a" b') })).toBe(false);
  });
  it('la validación general sigue rechazando subconsultas', () => {
    expect(validQueryStructure({ tableOrView: wrap('v.a'), ...metrics('t') })).toBe(false);
    expect(validSubqueryStructure({ tableOrView: wrap('v.a'), ...metrics('t') })).toBe(true);
  });
});
