import { describe, it, expect } from 'vitest';
import {
  Actor,
  buildDashboardLink,
  computeCapabilities,
  isApiPathAllowedForShared,
  isValidEmail,
  mergeSharedQueryConfig,
  validateShareDelete,
  validateShareUpsert,
} from '../dashboard-permissions';

const actor = (role: string, extra: Partial<Actor> = {}): Actor => ({
  id: `id-${role}`,
  email: `${role}@ejemplo.cl`,
  role,
  isApiToken: false,
  ...extra,
});

describe('computeCapabilities', () => {
  it('superadmin tiene todo aunque no tenga share', () => {
    const c = computeCapabilities(actor('superadmin'), null, null);
    expect(c).toMatchObject({ canView: true, canEdit: true, canDelete: true, canShare: true, canManageShares: true });
    expect(c.grantableRoles).toEqual(['lector', 'colaborador', 'propietario']);
  });

  it.each([
    ['owner', true, true, true],
    ['admin', true, true, true],
    ['editor', true, false, false],
    ['viewer', false, false, false],
  ] as const)('member %s del workspace', (role, canEdit, canDelete, canShare) => {
    expect(computeCapabilities(actor('member'), null, role))
      .toMatchObject({ canView: true, canEdit, canDelete, canShare, canManageShares: canShare, effectiveRole: 'miembro' });
  });

  it('member sin pertenencia ni share no ve nada', () => {
    expect(computeCapabilities(actor('member'), null, null).canView).toBe(false);
  });

  it('el acceso es la unión del rol del workspace y del share, y el share nunca borra', () => {
    expect(computeCapabilities(actor('member'), 'propietario', 'viewer'))
      .toMatchObject({ canEdit: true, canDelete: false, canManageShares: true, effectiveRole: 'propietario' });
    expect(computeCapabilities(actor('member'), 'lector', null)).toMatchObject({ canView: true, canEdit: false });
  });

  it('token API: según su rol en el workspace; borra solo con permiso explícito y nunca comparte', () => {
    const token = actor('api_token', { isApiToken: true });
    expect(computeCapabilities(token, 'propietario', null).canView).toBe(false);
    expect(computeCapabilities(token, null, 'viewer')).toMatchObject({ canView: true, canEdit: false });
    expect(computeCapabilities(token, null, 'editor')).toMatchObject({ canEdit: true, canDelete: false, canShare: false });
    expect(computeCapabilities({ ...token, permissions: { delete: true } }, null, 'editor').canDelete).toBe(true);
    expect(computeCapabilities({ ...token, permissions: { delete: true } }, null, 'viewer').canDelete).toBe(false);
  });

  it('invitado sin share no ve nada, aunque figure en el workspace', () => {
    expect(computeCapabilities(actor('shared'), null, 'owner').canView).toBe(false);
  });

  it('invitado lector: solo ve', () => {
    const c = computeCapabilities(actor('shared'), 'lector', null);
    expect(c).toMatchObject({ canView: true, canEdit: false, canDelete: false, canShare: false });
  });

  it('invitado colaborador: ve y comparte solo como lector', () => {
    const c = computeCapabilities(actor('shared'), 'colaborador', null);
    expect(c).toMatchObject({ canView: true, canEdit: false, canShare: true, canManageShares: false });
    expect(c.grantableRoles).toEqual(['lector']);
  });

  it('invitado propietario: edita y administra, pero no borra el dashboard', () => {
    const c = computeCapabilities(actor('shared'), 'propietario', null);
    expect(c).toMatchObject({ canView: true, canEdit: true, canDelete: false, canManageShares: true });
  });

  it('pending no tiene acceso', () => {
    expect(computeCapabilities(actor('pending'), 'propietario', 'owner').canView).toBe(false);
  });
});

describe('validateShareUpsert', () => {
  const owner = actor('shared');
  const ownerCaps = computeCapabilities(owner, 'propietario', null);
  const colab = actor('shared', { id: 'colab', email: 'colab@ejemplo.cl' });
  const colabCaps = computeCapabilities(colab, 'colaborador', null);
  const base = { existingRole: null, ownerCount: 1 } as const;

  it('propietario puede otorgar cualquier rol', () => {
    expect(validateShareUpsert({ ...base, actor: owner, caps: ownerCaps, targetEmail: 'a@b.cl', role: 'propietario' }).ok).toBe(true);
  });

  it('colaborador solo otorga lector', () => {
    expect(validateShareUpsert({ ...base, actor: colab, caps: colabCaps, targetEmail: 'a@b.cl', role: 'lector' }).ok).toBe(true);
    const r = validateShareUpsert({ ...base, actor: colab, caps: colabCaps, targetEmail: 'a@b.cl', role: 'colaborador' });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it('colaborador no degrada a otro colaborador', () => {
    const r = validateShareUpsert({ ...base, actor: colab, caps: colabCaps, targetEmail: 'x@b.cl', role: 'lector', existingRole: 'colaborador' });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it('lector no comparte', () => {
    const r = validateShareUpsert({ ...base, actor: owner, caps: computeCapabilities(owner, 'lector', null), targetEmail: 'a@b.cl', role: 'lector' });
    expect(r).toMatchObject({ ok: false, status: 403 });
  });

  it('rechaza correo y rol no válidos', () => {
    expect(validateShareUpsert({ ...base, actor: owner, caps: ownerCaps, targetEmail: 'no-es-correo', role: 'lector' })).toMatchObject({ status: 400 });
    expect(validateShareUpsert({ ...base, actor: owner, caps: ownerCaps, targetEmail: 'a@b.cl', role: 'admin' })).toMatchObject({ status: 400 });
  });

  it('nadie cambia su propio acceso (salvo superadmin)', () => {
    const r = validateShareUpsert({ ...base, actor: owner, caps: ownerCaps, targetEmail: owner.email.toUpperCase(), role: 'lector', existingRole: 'propietario', ownerCount: 2 });
    expect(r).toMatchObject({ ok: false, error: 'SELF_CHANGE_FORBIDDEN' });
  });

  it('no se degrada al último propietario', () => {
    const sa = actor('superadmin');
    const r = validateShareUpsert({ actor: sa, caps: computeCapabilities(sa, null, null), targetEmail: 'p@b.cl', role: 'lector', existingRole: 'propietario', ownerCount: 1 });
    expect(r).toMatchObject({ ok: false, status: 409, error: 'LAST_OWNER' });
  });
});

describe('validateShareDelete', () => {
  const owner = actor('shared');
  const colab = actor('shared', { id: 'colab' });
  it('propietario quita cualquiera salvo el último propietario', () => {
    const caps = computeCapabilities(owner, 'propietario', null);
    expect(validateShareDelete({ actor: owner, caps, existing: { role: 'colaborador', createdBy: null }, ownerCount: 1 }).ok).toBe(true);
    expect(validateShareDelete({ actor: owner, caps, existing: { role: 'propietario', createdBy: null }, ownerCount: 1 })).toMatchObject({ status: 409 });
  });
  it('colaborador solo quita lectores que él otorgó', () => {
    const caps = computeCapabilities(colab, 'colaborador', null);
    expect(validateShareDelete({ actor: colab, caps, existing: { role: 'lector', createdBy: 'colab' }, ownerCount: 1 }).ok).toBe(true);
    expect(validateShareDelete({ actor: colab, caps, existing: { role: 'lector', createdBy: 'otro' }, ownerCount: 1 })).toMatchObject({ status: 403 });
  });
  it('404 si el correo no tiene acceso', () => {
    const caps = computeCapabilities(owner, 'propietario', null);
    expect(validateShareDelete({ actor: owner, caps, existing: null, ownerCount: 1 })).toMatchObject({ status: 404 });
  });
});

describe('isApiPathAllowedForShared', () => {
  it.each([
    ['/api/v1/auth/me', 'GET', true],
    ['/api/bi/dashboards', 'GET', true],
    ['/api/bi/dashboards', 'POST', false],
    ['/api/bi/dashboards/D003', 'GET', true],
    ['/api/bi/dashboards/D003/shares', 'POST', true],
    ['/api/bi/cards/abc', 'PATCH', true],
    ['/api/bi/query', 'POST', true],
    ['/api/bi/folders', 'POST', false],
    ['/api/bi/alerts/evaluate', 'POST', false],
    ['/api/database/tables', 'GET', false],
    ['/api/v1/tables/x/records', 'GET', false],
    ['/api/admin/users', 'GET', false],
    ['/api/v1/tokens', 'POST', false],
  ])('%s %s → %s', (path, method, expected) => {
    expect(isApiPathAllowedForShared(path, method)).toBe(expected);
  });
});

describe('mergeSharedQueryConfig', () => {
  const stored = { tableOrView: 'ventas', metrics: [{ aggregation: 'count' }], filters: [{ field: 'canal', operator: 'eq', value: 'ML' }], limit: 100 };

  it('conserva tabla, métricas y límite guardados aunque el cliente envíe otros', () => {
    const r = mergeSharedQueryConfig(stored, { tableOrView: 'users', metrics: [], limit: 999999, rawSql: 'select 1' });
    expect(r.tableOrView).toBe('ventas');
    expect(r.limit).toBe(100);
    expect(r.metrics).toEqual(stored.metrics);
    expect(r.rawSql).toBeUndefined();
  });

  it('suma filtros válidos y rango de fechas, sin duplicar los guardados', () => {
    const r = mergeSharedQueryConfig(stored, {
      filters: [stored.filters[0], { field: 'sku', operator: 'eq', value: 'A' }, { field: 'x', operator: 'DROP' }],
      dateRange: { field: 'fecha', preset: 'last_7_days' },
    });
    expect(r.filters).toHaveLength(2);
    expect(r.dateRange).toEqual({ field: 'fecha', preset: 'last_7_days', startDate: undefined, endDate: undefined });
  });
});

describe('utilidades', () => {
  it('isValidEmail', () => {
    expect(isValidEmail(' Dhayis27@Gmail.com ')).toBe(true);
    expect(isValidEmail('a@b')).toBe(false);
  });
  it('buildDashboardLink', () => {
    expect(buildDashboardLink('https://fluxtable.yarken.cl/', 'D003')).toBe('https://fluxtable.yarken.cl/d/D003?tab=1');
  });
});
