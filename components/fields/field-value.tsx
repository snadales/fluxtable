import type { ReactNode } from 'react';
import type { ColumnDef } from '@/components/grid/data-grid';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, formatDate, formatNumber } from '@/lib/formatters';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif)($|\?)/i;
export const UNKNOWN_OPTION = 'Opción no disponible';

type Option = { id?: string; value: string; color?: string };
const empty = (value: unknown) => value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value]);
const optionsOf = (column: ColumnDef): Option[] | null => (Array.isArray(column.options?.options) ? column.options!.options : null);

/** Opciones elegidas. Se guarda el id, pero las integraciones también envían la etiqueta o «a,b». */
export function chosenOptions(column: ColumnDef, value: unknown): { raw: string; label: string; color?: string; id?: string }[] {
  if (empty(value)) return [];
  const options = optionsOf(column);
  const find = (raw: string) => options?.find((o) => o.id === raw || o.value === raw);
  let items = list(value).map(String);
  if ((column.type as string) === 'multiselect' && typeof value === 'string' && !find(value)) {
    items = value.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return items.map((raw) => {
    const option = find(raw);
    return { raw, id: option?.id ?? option?.value, label: option?.value ?? (options ? UNKNOWN_OPTION : raw), color: option?.color };
  });
}

/** Nombre visible de un registro relacionado o de un resultado calculado, sin identificadores internos. */
function itemName(item: unknown): string {
  if (item === null || item === undefined || item === '') return '';
  if (typeof item === 'object') {
    const { label, value, name } = item as Record<string, unknown>;
    return itemName(label ?? value ?? name ?? '');
  }
  if (typeof item === 'boolean') return item ? 'Sí' : 'No';
  return UUID.test(String(item)) ? 'Registro relacionado' : String(item);
}

export function attachmentFiles(value: unknown): { name: string; url?: string }[] {
  if (empty(value)) return [];
  return list(value).map((item) => {
    const data = (item && typeof item === 'object' ? item : { url: item }) as Record<string, unknown>;
    const url = typeof data.url === 'string' && /^(https?:\/\/|\/(?!\/))/.test(data.url) ? data.url : undefined;
    const last = url?.split('?')[0].split('/').pop() ?? '';
    const name = String(data.name ?? data.filename ?? (UUID.test(last) ? '' : last)) || 'Archivo adjunto';
    return { name, url };
  });
}

/** Texto de un valor según el tipo del campo. */
export function fieldText(column: ColumnDef, value: unknown): string {
  if (empty(value)) return '—';
  const type = column.type as string;
  const format = column.options?.format;
  if (type === 'number' && format !== 'percent') {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString('es-CL', { maximumFractionDigits: 10 }) : String(value);
  }
  if (type === 'number') return formatNumber(String(value), format);
  if (type === 'progress') return formatNumber(String(value), 'percent');
  if (type === 'currency') return formatCurrency(String(value), column.options).formattedText;
  if (type === 'date') return formatDate(String(value), column.options?.dateFormat);
  if (type === 'boolean') return value && value !== 'false' ? 'Sí' : 'No';
  if (type === 'select' || type === 'multiselect') return chosenOptions(column, value).map((o) => o.label).join(', ');
  if (type === 'attachment') return attachmentFiles(value).map((f) => f.name).join(', ');
  return list(value).map(itemName).filter(Boolean).join(', ') || '—';
}

export function FieldValue({ column, value }: { column: ColumnDef; value: unknown }): ReactNode {
  const type = column.type as string;
  if (!empty(value) && (type === 'select' || type === 'multiselect')) {
    return <span className="inline-flex flex-wrap gap-1">
      {chosenOptions(column, value).map((o) => <Badge key={o.raw} label={o.label} colorId={o.color} />)}
    </span>;
  }
  if (!empty(value) && type === 'attachment') {
    return <span className="flex flex-col gap-2">
      {attachmentFiles(value).map((file, index) => <span key={index} className="flex items-center gap-2">
        {file.url && IMAGE.test(file.url) && // eslint-disable-next-line @next/next/no-img-element
          <img src={file.url} alt="" className="h-11 w-11 rounded-md border border-line object-cover" />}
        <span className="[overflow-wrap:anywhere]">{file.name}</span>
      </span>)}
    </span>;
  }
  return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{fieldText(column, value)}</span>;
}
