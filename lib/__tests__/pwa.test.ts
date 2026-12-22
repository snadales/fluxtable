import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import manifest from '@/app/manifest';
import { mobileGesture } from '@/lib/mobile-gestures';
import { clearDrafts } from '@/lib/pwa-session';
import { recordValue } from '@/components/grid/mobile-records';

describe('PWA', () => {
  it('declara instalación autónoma con iconos PNG', () => {
    expect(manifest()).toMatchObject({ scope: '/', start_url: '/', display: 'standalone', lang: 'es' });
    for (const icon of manifest().icons!) expect(readFileSync('public' + icon.src).subarray(1, 4).toString()).toBe('PNG');
  });
  it('limpia borradores de vistas y conserva preferencias', () => {
    const storage = { 'view:a:draft': '{}', 'view:b:draft': '{}', theme: 'dark',
      removeItem: vi.fn() };
    clearDrafts(storage as unknown as Storage);
    expect(storage.removeItem.mock.calls).toEqual([['view:a:draft'], ['view:b:draft']]);
  });
  it('solo intercepta recursos estáticos propios y jamás HTML, APIs o páginas públicas', async () => {
    const listeners = new Map<string, (event: any) => void>();
    const put = vi.fn();
    const response = { ok: true, redirected: false, type: 'basic',
      headers: new Headers({ 'cache-control': 'public, max-age=31536000, immutable' }), clone: () => response };
    runInNewContext(readFileSync('public/sw.js', 'utf8'), {
      self: { location: { origin: 'https://example.test' }, addEventListener: (name: string, fn: any) => listeners.set(name, fn) },
      URL, fetch: vi.fn(async () => response), caches: { open: async () => ({ put }) },
    });
    const handle = listeners.get('fetch')!;
    for (const path of ['/api/database/rows/table/123', '/api/public/views/token', '/p/token', '/t/123',
      '/_next/image?url=abc', '/_next/static/chunk.js?private=1', 'https://other.test/_next/static/main.js']) {
      const respondWith = vi.fn();
      handle({ request: { method: 'GET', mode: 'cors', url: new URL(path, 'https://example.test').href, headers: new Headers() }, respondWith });
      expect(respondWith).not.toHaveBeenCalled();
    }
    const respondWith = vi.fn();
    handle({ request: { method: 'GET', mode: 'cors', url: 'https://example.test/_next/static/chunk.js', headers: new Headers() }, respondWith });
    expect(respondWith).toHaveBeenCalledOnce();
    await expect(respondWith.mock.calls[0][0]).resolves.toBe(response);
    expect(put).toHaveBeenCalledOnce();
    response.headers.set('cache-control', 'private, no-store, immutable');
    handle({ request: { method: 'GET', mode: 'cors', url: 'https://example.test/_next/static/chunk.js', headers: new Headers() }, respondWith });
    await expect(respondWith.mock.calls[1][0]).resolves.toBe(response);
    expect(put).toHaveBeenCalledOnce();
  });
  it('reconoce arrastre hacia abajo y regreso desde el borde sin confundir otros gestos', () => {
    expect(mobileGesture({ x: 100, y: 10 }, { x: 120, y: 125 }, 'records')).toBe('refresh');
    expect(mobileGesture({ x: 10, y: 100 }, { x: 130, y: 110 }, 'detail')).toBe('back');
    expect(mobileGesture({ x: 100, y: 100 }, { x: 220, y: 110 }, 'detail')).toBeNull();
    expect(mobileGesture({ x: 100, y: 100 }, { x: 180, y: 170 }, 'records')).toBeNull();
  });
  it('mantiene la escala aprobada y las etiquetas de selección en tarjetas', () => {
    const column = { id: 'x', name: 'Avance', type: 'number' as const, width: 100, options: { format: 'percent' } };
    expect(recordValue(column, 45)).toMatch(/45\s*%/);
    expect(recordValue({ ...column, type: 'select', options: { options: [{ id: 'a', value: 'Activo' }] } }, 'a')).toBe('Activo');
  });
});
