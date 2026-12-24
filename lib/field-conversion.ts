import { z } from 'zod';
import type { fields } from '@/db/schema';

type Field = typeof fields.$inferSelect;
type Definition = Pick<Field, 'type' | 'options'>;

export const convertibleTypes = ['text', 'number', 'currency', 'date', 'select', 'boolean', 'rating', 'progress'] as const;
export const conversionInput = z.object({
  targetType: z.enum(convertibleTypes),
  options: z.record(z.string(), z.unknown()).default({}),
  dryRun: z.boolean().default(false),
  revision: z.string().optional(),
}).strict();

const choices = z.array(z.object({
  id: z.string().min(1), value: z.string().trim().min(1), color: z.string().optional(),
}));
const optionsSchema = z.object({
  format: z.string().optional(),
  currencySymbol: z.string().max(20).optional(),
  precision: z.number().int().min(0).max(20).optional(),
  decimalSeparator: z.enum([',', '.', '']).optional(),
  thousandsSeparator: z.enum([',', '.', ' ']).optional(),
  dateFormat: z.enum(['DD/MM/YYYY', 'YYYY-MM-DD', 'MM/DD/YYYY']).optional(),
}).passthrough();

export function validFieldOptions(type: Field['type'], options: unknown) {
  const result = optionsSchema.safeParse(options);
  if (!result.success) return false;
  const { format } = result.data;
  if (format === 'percent' && type !== 'number') return false;
  if (type === 'number' && format && !['number', 'decimal', 'percent'].includes(format)) return false;
  if (['select', 'multiselect'].includes(type) && result.data.options !== undefined) {
    const list = choices.safeParse(result.data.options);
    if (!list.success || new Set(list.data.map(o => o.id)).size !== list.data.length) return false;
  }
  return true;
}

export function parseChileanNumber(value: string) {
  const text = value.trim().replace(/\s*%$/, '');
  if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?$/.test(text)) {
    return Number(text.replaceAll('.', '').replace(',', '.'));
  }
  return /^[+-]?\d+\.\d+$/.test(text) ? Number(text) : NaN;
}

// null es una celda vacía. undefined indica que la conversión perdería información.
export function convertValue(value: unknown, source: Definition, target: Definition): unknown {
  // Un cambio de formato numérico no reescribe datos, incluidas cadenas de importaciones antiguas.
  if (source.type === 'number' && target.type === 'number') {
    if (target.options.format !== 'percent' || value == null || value === '') return value;
    const n = typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : value;
    return typeof n === 'number' && n >= 0 && n <= 100 ? value : undefined;
  }
  if (value == null || (typeof value === 'string' && value.trim() === '')) return null;
  if (typeof value === 'object') return undefined;
  const label = source.type === 'select' && Array.isArray(source.options.options)
    ? source.options.options.find(o => o.id === value)?.value ?? value : value;
  const text = String(label).trim();
  switch (target.type) {
    case 'text': return String(label);
    case 'select': {
      const options = target.options.options ?? [];
      return options.find((o: { id: string }) => o.id === value)?.id ??
        options.find((o: { value: string }) => o.value === text)?.id;
    }
    case 'date': {
      const iso = text.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, '$3-$2-$1');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || isNaN(Date.parse(iso))) return undefined;
      return new Date(iso).toISOString().startsWith(iso) ? iso : undefined;
    }
    case 'boolean':
      if (/^(true|sí|si|1)$/i.test(text)) return true;
      if (/^(false|no|0)$/i.test(text)) return false;
      return undefined;
    case 'currency':
    case 'number':
    case 'progress':
    case 'rating': {
      const number = typeof label === 'number' ? label : typeof label === 'boolean' ? Number(label) : parseChileanNumber(text);
      if (!Number.isFinite(number)) return undefined;
      if ((target.type === 'progress' || target.options.format === 'percent') && (number < 0 || number > 100)) return undefined;
      if (target.type === 'rating' && (!Number.isInteger(number) || number < 1 || number > 5)) return undefined;
      return number;
    }
    default: return undefined;
  }
}

export function referencesField(value: unknown, field: Pick<Field, 'id' | 'name'>): boolean {
  if (typeof value === 'string') {
    return value === field.name || value.includes(field.id) ||
      Array.from(value.matchAll(/\{([^{}]+)\}/g)).some(match => match[1].trim() === field.name);
  }
  return !!value && typeof value === 'object' && Object.values(value).some(v => referencesField(v, field));
}
