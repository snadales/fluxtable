import { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { middleware } from '@/middleware';

const mocks = vi.hoisted(() => ({
  session: vi.fn(), table: vi.fn(), dashboard: vi.fn(),
}));
vi.mock('@/lib/auth/auth-guard', () => ({ authenticateRequest: mocks.session }));
vi.mock('@/lib/auth/database-access', () => ({ tableAccess: mocks.table }));
vi.mock('@/lib/auth/dashboard-access', () => ({
  actorOf: (user: unknown) => user, authorizeDashboard: mocks.dashboard,
}));

const get = (path: string) => middleware(new NextRequest('https://app.example.test' + path));
const member = { role: 'member', id: 'test' };

it('solo redirige el código de un dashboard accesible y conserva tab', async () => {
  mocks.session.mockResolvedValue({ authenticated: true, user: member });
  mocks.dashboard.mockResolvedValueOnce({ ok: false });
  expect((await get('/?dashboard=D003')).status).toBe(404);
  mocks.dashboard.mockResolvedValue({ ok: true, dashboard: { id: 'id3' } });
  const response = await get('/?dashboard=D003&tab=Ingresos');
  expect(mocks.dashboard).toHaveBeenCalledWith(member, 'D003', 'view');
  expect(response.headers.get('location')).toBe('https://app.example.test/d/id3?tab=Ingresos');
  expect((await get('/d/id3?tab=2')).status).toBe(200);
});

it('exige lectura de la tabla y excluye invitados', async () => {
  mocks.session.mockResolvedValue({ authenticated: true, user: member });
  mocks.table.mockResolvedValueOnce({ authenticated: false }).mockResolvedValue({ authenticated: true });
  expect((await get('/t/865/v/abc')).status).toBe(404);
  expect(mocks.table).toHaveBeenCalledWith(member, '865', 'viewer');
  expect((await get('/t/865/v/abc')).status).toBe(200);
  mocks.session.mockResolvedValue({ authenticated: true, user: { role: 'shared' } });
  expect((await get('/t/865/v/abc')).status).toBe(404);
});
