import { expect, it } from 'vitest';
import { convertValue, validFieldOptions } from '../field-conversion';
import { formatNumber } from '../formatters';

const text = { type: 'text', options: {} } as const;
const number = { type: 'number', options: {} } as const;
const percent = { type: 'number', options: { format: 'percent' } } as const;

it('mantiene la escala numérica al mostrar un porcentaje', () => {
  for (const n of [0, 0.45, 45, 100]) expect(convertValue(n, number, percent)).toBe(n);
  for (const old of ['0.123', '45,5', '', null]) expect(convertValue(old, number, percent)).toBe(old);
  expect(convertValue(101, number, percent)).toBeUndefined();
  expect(formatNumber(45, 'percent')).toBe('45 %');
  expect(formatNumber(0.45, 'percent')).toBe('0,45 %');
  expect(formatNumber(null, 'percent')).toBe('');
  expect(convertValue('101%', text, percent)).toBeUndefined();
  expect(validFieldOptions('text', percent.options)).toBe(false);
  expect(validFieldOptions('number', { format: 'arbitrario' })).toBe(false);
});

it.each([['45%', 45], ['1.234,5', 1234.5], ['-0,45', -0.45], ['  ', null], ['45abc', undefined],
  ['1.2.3', undefined], ['0.5', 0.5]])('interpreta %s sin aceptar sufijos inválidos', (value, expected) => {
  expect(convertValue(value, text, number)).toBe(expected);
});

it('valida fechas, casillas, estrellas y etiquetas de selección', () => {
  const date = { type: 'date', options: {} } as const;
  expect(convertValue('29/02/2024', text, date)).toBe('2024-02-29');
  expect(convertValue('29/02/2023', text, date)).toBeUndefined();
  expect(convertValue('Sí', text, { ...text, type: 'boolean' })).toBe(true);
  expect(convertValue(6, number, { ...text, type: 'rating' })).toBeUndefined();
  const select = { type: 'select', options: { options: [{ id: 'a', value: 'Alta' }] } } as const;
  expect(convertValue('Alta', text, select)).toBe('a');
  expect(convertValue('a', select, text)).toBe('Alta');
});
