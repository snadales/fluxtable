import { createHash } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { isUuid } from '@/lib/auth/database-access';
import { acquireLink, activeLink } from './links';
import { cardData, dashboardCards } from './dashboard-cards';

const { biDashboards, publicLinks: links, workspaces } = schema;
export const selectedCards = z.array(z.object({
  id: z.string().uuid(), revision: z.string().regex(/^[a-f0-9]{64}$/),
}).strict()).min(1).max(100);
const settings = z.object({ name: z.string(), cards: selectedCards }).strict();
const missing = { status: 404 } as const;

async function open(token: string, cardId?: string) {
  if (!/^[\w-]{43}$/.test(token)) return missing;
  const tokenHash = createHash('sha256').update(token).digest('hex');
  const access = await acquireLink('dashboard', eq(links.tokenHash, tokenHash));
  if (access.status !== 200) return access;
  const { link } = access;
  const parsed = settings.safeParse(link.settings);
  if (!parsed.success) return missing;
  const selected = parsed.data.cards.filter(c => !cardId || c.id === cardId);
  if (!selected.length) return missing;
  const [dashboard] = await db.select({ id: biDashboards.id, workspaceId: biDashboards.workspaceId })
    .from(biDashboards).innerJoin(workspaces, eq(biDashboards.workspaceId, workspaces.id))
    .where(and(eq(biDashboards.id, link.resourceId), isNull(workspaces.deletedAt)));
  if (!dashboard) return missing;
  const { allowed } = await dashboardCards(dashboard, selected.map(c => c.id));
  const cards = allowed.filter(a => selected.some(c => a.id === c.id && a.revision === c.revision));
  if (!cards.length) return missing;
  async function stillActive() {
    const [current] = await db.select({ id: links.id }).from(links)
      .where(and(activeLink('dashboard'), eq(links.tokenHash, tokenHash)));
    return !!current;
  }
  return { status: 200, name: parsed.data.name, cards, stillActive } as const;
}

export async function readDashboard(token: string) {
  const access = await open(token);
  if (access.status !== 200) return access;
  const cards = access.cards.map(({ id, name, chartType }) => ({ id, name, chartType }));
  if (!await access.stillActive()) return missing;
  return { status: 200, data: { name: access.name, cards } } as const;
}

export async function readCard(token: string, cardId: string) {
  if (!isUuid(cardId)) return missing;
  const access = await open(token, cardId);
  if (access.status !== 200) return access;
  try {
    const data = await cardData(access.cards[0]);
    if (!await access.stillActive()) return missing;
    return { status: 200, data } as const;
  } catch {
    // Los errores de PostgreSQL pueden contener SQL, parámetros o nombres internos.
    return missing;
  }
}
