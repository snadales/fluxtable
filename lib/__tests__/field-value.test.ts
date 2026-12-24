import { describe, expect, it } from 'vitest';
import { attachmentFiles, fieldText } from '@/components/fields/field-value';
import type { ColumnDef } from '@/components/grid/data-grid';

const column = (type: string, options?: Record<string, any>) => ({ id: 'c', name: 'Campo', type, options } as unknown as ColumnDef);
const channels = column('multiselect', { options: [{ id: 'op1', value: 'Web' }, { id: 'op3', value: 'Tienda' }] });
const uuid = '3f2b6c1e-8a4d-4e2b-9c1a-7d5e2f9a0b11';

describe('fieldText (#100)', () => {
  it('muestra nombres de opciones, también si llegan como «a,b»', () => {
    expect(fieldText(channels, ['op3', 'op1'])).toBe('Tienda, Web');
    expect(fieldText(channels, 'op3,op1')).toBe('Tienda, Web');
    expect(fieldText(channels, ['borrada'])).toBe('Opción no disponible');
  });

  it('no muestra identificadores de registros relacionados', () => {
    expect(fieldText(column('relation'), [uuid])).toBe('Registro relacionado');
    expect(fieldText(column('relation'), [{ id: uuid, label: 'Proveedor A' }])).toBe('Proveedor A');
    expect(fieldText(column('lookup'), ['Uno', 'Dos'])).toBe('Uno, Dos');
  });

  it('nombra los adjuntos y descarta direcciones no seguras', () => {
    expect(attachmentFiles([{ filename: 'guia.pdf', url: 'javascript:alert(1)' }])).toEqual([{ name: 'guia.pdf', url: undefined }]);
    expect(attachmentFiles(`/api/files/${uuid}`)[0].name).toBe('Archivo adjunto');
  });

  it('formatea en es-CL según el tipo', () => {
    expect(fieldText(column('number'), 1234.5)).toBe('1.234,5');
    expect(fieldText(column('boolean'), false)).toBe('No');
    expect(fieldText(column('date'), '2026-12-24')).toBe('24/12/2026');
    expect(fieldText(column('text'), '')).toBe('—');
  });
});
