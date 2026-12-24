import { DrizzleQueryError } from 'drizzle-orm/errors';
import { PgPreparedQuery } from 'drizzle-orm/pg-core';

/**
 * Desde drizzle-orm 0.44 un fallo llega envuelto en `DrizzleQueryError`, cuyo mensaje incluye
 * la consulta y sus parámetros. Varias rutas devuelven o registran `error.message`, así que se
 * entrega el error original de PostgreSQL, como antes.
 */
const prototype = PgPreparedQuery.prototype as unknown as {
  queryWithCache: (...args: unknown[]) => Promise<unknown>;
  unwrapsQueryErrors?: boolean;
};

if (!prototype.unwrapsQueryErrors) {
  const queryWithCache = prototype.queryWithCache;
  prototype.queryWithCache = async function (this: unknown, ...args: unknown[]) {
    try {
      return await queryWithCache.apply(this, args);
    } catch (error) {
      throw error instanceof DrizzleQueryError && error.cause ? error.cause : error;
    }
  };
  prototype.unwrapsQueryErrors = true;
}
