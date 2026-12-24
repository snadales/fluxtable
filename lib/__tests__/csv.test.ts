import { describe, expect, it } from 'vitest';
import { isNumericColumn, toCsv } from '@/lib/csv';

const body = (value: unknown, numeric = false) => toCsv(['c'], [[value]], [numeric]).split('\r\n')[1];

describe('toCsv', () => {
  it.each(['=', '+', '-', '@', '\t', '\r'])('antepone apóstrofo al texto que empieza con %j, también tras espacios', (char) => {
    expect(body(char + 'x')).toBe(`"'${char}x"`);
    expect(body('  ' + char + 'x')).toBe(`"'  ${char}x"`);
    expect(body(char + 'x', true)).toBe(`"'${char}x"`);
  });

  it('no toca los números negativos', () => {
    expect(body(-5)).toBe('"-5"');
    expect(body('-5,5', true)).toBe('"-5,5"');
    expect(body('-3 %', true)).toBe('"-3 %"');
    expect(body('-5')).toBe('"\'-5"');
    expect(body('-1+2', true)).toBe('"\'-1+2"');
  });

  it('conserva comillas, saltos de línea, tildes y vacíos, con BOM y CRLF', () => {
    expect(toCsv(['Año', '=n'], [['di "ñ"\ny más', null]]))
      .toBe('\ufeff"Año";"\'=n"\r\n"di ""ñ""\ny más";""\r\n');
  });

  it('da el mismo archivo con valores de la app o con el texto de un enlace público', () => {
    const numeric = ['text', 'number'].map(isNumericColumn);
    expect(toCsv(['A', 'B'], [['@ana', -7]], numeric)).toBe(toCsv(['A', 'B'], [['@ana', '-7']], numeric));
  });
});
