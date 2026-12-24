import { describe, expect, it } from 'vitest';
import { validateRecord, type ValidatedField } from '../record-validation';

const options = { options: [{ id: 'op-1', value: 'Alta' }, { id: 'op-2', value: 'Baja' }] };
type Case = [string, Omit<ValidatedField, 'id'>, [unknown, unknown][], unknown[], string];

const cases: Case[] = [
  ['número', { type: 'number' }, [[12, 12], ['12', 12], ['-3,5', -3.5]], ['abc', '1.234,5', '0x10', NaN, Infinity, true], 'INVALID_NUMBER'],
  ['moneda', { type: 'currency' }, [['1000', 1000]], ['$ 1000'], 'INVALID_NUMBER'],
  ['porcentaje', { type: 'number', options: { format: 'percent' } }, [[0, 0], ['45,5', 45.5], [100, 100]], [-1, 101, 'x'], 'INVALID_PERCENT'],
  ['progreso', { type: 'progress' }, [['50', 50]], [150], 'INVALID_PERCENT'],
  ['fecha', { type: 'date' }, [['2028-02-29', '2028-02-29'], ['2026-01-05T10:30:00-03:00', '2026-01-05T10:30:00-03:00']],
    ['2026-02-29', '2026-13-01', '05/01/2026', 20260105, '2026-01-05T25:00'], 'INVALID_DATE'],
  ['sí/no', { type: 'boolean' }, [[false, false], ['true', true], ['false', false]], ['sí', 1], 'INVALID_BOOLEAN'],
  ['selección', { type: 'select', options }, [['op-1', 'op-1'], ['Alta', 'Alta']], ['Media', ['op-1']], 'INVALID_OPTION'],
  ['selección múltiple', { type: 'multiselect', options }, [[['op-1', 'Baja'], ['op-1', 'Baja']], [[], []]], [['op-1', 'x'], 'x'], 'INVALID_OPTION'],
  ['correo', { type: 'text', options: { format: 'email' } }, [['a@example.test', 'a@example.test']], ['a@b', 'a b@c.cl'], 'INVALID_EMAIL'],
  ['URL', { type: 'text', options: { format: 'url' } }, [['https://example.test/x', 'https://example.test/x']],
    ['javascript:alert(1)', 'ftp://example.test', 'example.test', 'http://'], 'INVALID_URL'],
  ['fórmula', { type: 'formula' }, [], ['1'], 'READ_ONLY_FIELD'],
  ['lookup', { type: 'lookup' }, [], [1], 'READ_ONLY_FIELD'],
  ['rollup', { type: 'rollup' }, [], [1], 'READ_ONLY_FIELD'],
  ['texto', { type: 'text' }, [['abc', 'abc']], [], ''],
];

describe.each(cases)('%s', (_name, shape, valid, invalid, code) => {
  const fields = [{ id: 'f', name: 'Campo', ...shape }];

  it('acepta y normaliza los válidos', () => {
    for (const [input, output] of valid) {
      expect(validateRecord({ f: input }, fields)).toEqual({ values: { f: output }, errors: [] });
    }
  });

  it('rechaza los inválidos sin alterarlos', () => {
    for (const input of invalid) {
      const result = validateRecord({ f: input }, fields);
      expect(result.errors, String(input)).toMatchObject([{ field: 'Campo', fieldId: 'f', code }]);
      expect(result.values.f).toBe(input);
    }
  });

  it('siempre permite el vacío', () => {
    for (const input of [null, '']) expect(validateRecord({ f: input }, fields).errors).toEqual([]);
  });
});

it('solo revisa los campos enviados', () => {
  const fields = [{ id: 'a', type: 'number' }, { id: 'b', type: 'number' }];
  expect(validateRecord({ a: 1 }, fields)).toEqual({ values: { a: 1 }, errors: [] });
});
