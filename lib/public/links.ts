import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';

const links = schema.publicLinks;
type Kind = 'view' | 'dashboard';

export function issueToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: createHash('sha256').update(token).digest('hex') };
}

export const activeLink = (kind: Kind) => and(eq(links.kind, kind), isNull(links.revokedAt),
  or(isNull(links.expiresAt), gt(links.expiresAt, sql`clock_timestamp()`)));

export const publicHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

const limit = 120;
const missing = { status: 404 } as const;

// Una sola ventana por enlace, compartida entre procesos, página, API y descargas.
export async function acquireLink(kind: Kind, identifier: SQL) {
  const reset = sql`${links.windowStart} <= clock_timestamp() - interval '1 minute'`;
  const [link] = await db.update(links).set({
    windowStart: sql`case when ${reset} then clock_timestamp() else ${links.windowStart} end`,
    windowHits: sql`case when ${reset} then 1 else least(${links.windowHits} + 1, ${limit + 1}) end`,
    lastUsedAt: sql`clock_timestamp()`,
    hits: sql`${links.hits} + 1`,
  }).where(and(identifier, activeLink(kind))).returning();
  if (!link) return missing;
  if (link.windowHits > limit) return { status: 429 } as const;
  return { status: 200, link } as const;
}
