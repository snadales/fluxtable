/** Reglas de valor por tipo de campo. Sin dependencias: la usan las rutas y el navegador. */
export type ValidationCode =
  | 'INVALID_NUMBER' | 'INVALID_PERCENT' | 'INVALID_DATE' | 'INVALID_BOOLEAN'
  | 'INVALID_OPTION' | 'INVALID_EMAIL' | 'INVALID_URL' | 'READ_ONLY_FIELD';

export type ValidatedField = {
  id: string;
  name?: string;
  type: string;
  options?: Record<string, any> | null;
};

export type ValidationError = { field: string; fieldId: string; code: ValidationCode; message: string };

export const VALIDATION_MESSAGES: Record<ValidationCode, string> = {
  INVALID_NUMBER: 'Escribe un número válido',
  INVALID_PERCENT: 'Indica un porcentaje entre 0 y 100',
  INVALID_DATE: 'Escribe una fecha válida (AAAA-MM-DD)',
  INVALID_BOOLEAN: 'Escribe true o false',
  INVALID_OPTION: 'La opción no existe en este campo',
  INVALID_EMAIL: 'Escribe un correo válido',
  INVALID_URL: 'Escribe una dirección que empiece con http:// o https://',
  READ_ONLY_FIELD: 'Este campo se calcula y no se puede escribir',
};

const NUMERIC_TYPES = ['number', 'currency', 'progress', 'rating'];
const READ_ONLY_TYPES = ['formula', 'rollup', 'lookup'];
// Admite coma o punto decimal, sin separador de miles (sería ambiguo).
const NUMBER = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)([eE][+-]?\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})([T ]([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Result = { value: unknown } | { code: ValidationCode };

function toNumber(value: unknown): number | null {
  const number = typeof value === 'string' && NUMBER.test(value.trim())
    ? Number(value.trim().replace(',', '.')) : value;
  return typeof number === 'number' && Number.isFinite(number) ? number : null;
}

function isDate(value: unknown) {
  const match = typeof value === 'string' ? DATE.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isWebUrl(value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s/]/i.test(value) || /\s/.test(value)) return false;
  try { new URL(value); return true; } catch { return false; }
}

function checkValue(field: ValidatedField, value: unknown): Result {
  if (value === null || value === undefined || value === '') return { value };
  if (READ_ONLY_TYPES.includes(field.type)) return { code: 'READ_ONLY_FIELD' };

  const format = field.options?.format;
  if (NUMERIC_TYPES.includes(field.type)) {
    const percent = field.type === 'progress' || format === 'percent';
    const number = toNumber(value);
    if (percent && (number === null || number < 0 || number > 100)) return { code: 'INVALID_PERCENT' };
    return number === null ? { code: 'INVALID_NUMBER' } : { value: number };
  }
  if (field.type === 'date') return isDate(value) ? { value } : { code: 'INVALID_DATE' };
  if (field.type === 'boolean') {
    if (typeof value === 'boolean') return { value };
    return value === 'true' || value === 'false' ? { value: value === 'true' } : { code: 'INVALID_BOOLEAN' };
  }
  if (field.type === 'select' || field.type === 'multiselect') {
    const options = field.options?.options;
    if (!Array.isArray(options)) return { value };
    const chosen = field.type === 'multiselect' && Array.isArray(value) ? value : [value];
    // Se guarda el id de la opción, pero las integraciones también envían su etiqueta.
    return chosen.every((item) => options.some((option) => option?.id === item || option?.value === item))
      ? { value } : { code: 'INVALID_OPTION' };
  }
  if (field.type === 'email' || format === 'email') {
    return typeof value === 'string' && EMAIL.test(value) ? { value } : { code: 'INVALID_EMAIL' };
  }
  if (field.type === 'url' || format === 'url') return isWebUrl(value) ? { value } : { code: 'INVALID_URL' };
  return { value };
}

/** Revisa solo los campos enviados. `values` trae los válidos normalizados y los demás tal como llegaron. */
export function validateRecord(changes: Record<string, unknown>, fields: ValidatedField[]) {
  const values = { ...changes };
  const errors: ValidationError[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(changes, field.id)) continue;
    const result = checkValue(field, changes[field.id]);
    if ('value' in result) values[field.id] = result.value;
    else errors.push({
      field: field.name ?? field.id, fieldId: field.id,
      code: result.code, message: VALIDATION_MESSAGES[result.code],
    });
  }
  return { values, errors };
}
