// Único armado de CSV: separador «;», BOM UTF-8 y CRLF, para Excel en es-CL.

const NUMERIC_TYPES = new Set(['number', 'currency', 'progress', 'rating', 'formula', 'rollup', 'lookup']);
export const isNumericColumn = (type: string) => NUMERIC_TYPES.has(type);

// Texto que una hoja de cálculo no debe interpretar: se le antepone un apóstrofo.
const UNSAFE = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^ *[\t\r\n]/u;
const PLAIN_NUMBER = /^-?\d+([.,]\d+)?([eE][+-]?\d+)?( %)?$/;

function quote(value: unknown, numeric = false) {
  const text = value === null || value === undefined ? '' : String(value);
  // Los números no se tocan, para conservar los negativos.
  const safe = typeof value === 'number' || (numeric && PLAIN_NUMBER.test(text)) || !UNSAFE.test(text);
  return '"' + (safe ? '' : "'") + text.replaceAll('"', '""') + '"';
}

export function toCsv(columns: string[], rows: unknown[][], numericColumns: boolean[] = []) {
  const lines = [
    columns.map((name) => quote(name)),
    ...rows.map((row) => row.map((value, i) => quote(value, numericColumns[i]))),
  ];
  return '\ufeff' + lines.map((line) => line.join(';')).join('\r\n') + '\r\n';
}
