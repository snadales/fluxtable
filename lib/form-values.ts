/** Lectura y conversión de la vista Formulario: solo se envía lo que la persona escribió. */
export type FormColumn = {
  id: string;
  fieldId?: string;
  type: string;
  options?: Record<string, any>;
  required?: boolean;
};

/** Tipos que no se capturan al crear: se calculan o se completan en el registro. */
export const RECORD_ONLY_TYPES = ['formula', 'attachment', 'relation', 'lookup', 'rollup'];

const REQUIRED_MESSAGE = 'Este campo es obligatorio.';

export const formControlName = (column: FormColumn) => column.fieldId ?? column.id;

/** Acepta `1.234,5` (es-CL) y `1234.5`. Devuelve null si no es un número. */
export function parseLocaleNumber(raw: string): number | null {
  let text = raw.replace(/[\s$%]/g, '');
  if (text.includes(',')) {
    if (!/^-?(\d+|\d{1,3}(\.\d{3})+),\d*$/.test(text)) return null;
    text = text.replace(/\./g, '').replace(',', '.');
  } else if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(text)) {
    text = text.replace(/\./g, '');
  }
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(text) ? Number(text) : null;
}

export function readFormValues(columns: FormColumn[], form: FormData) {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};

  for (const column of columns) {
    if (RECORD_ONLY_TYPES.includes(column.type)) continue;
    const name = formControlName(column);

    if (column.type === 'multiselect') {
      const chosen = form.getAll(name).filter((v): v is string => typeof v === 'string' && v !== '');
      if (chosen.length) values[column.id] = chosen;
      else if (column.required) errors[column.id] = REQUIRED_MESSAGE;
      continue;
    }

    const entry = form.get(name);
    const raw = typeof entry === 'string' ? entry : '';
    if (raw.trim() === '') {
      // Una casilla sin marcar es un valor válido (falso), no un campo pendiente.
      if (column.required && column.type !== 'boolean') errors[column.id] = REQUIRED_MESSAGE;
      continue;
    }

    if (column.type === 'boolean') {
      values[column.id] = true;
      continue;
    }

    if (['number', 'currency', 'progress', 'rating'].includes(column.type)) {
      const number = parseLocaleNumber(raw);
      const percent = column.type === 'progress' || column.options?.format === 'percent';
      if (number === null) errors[column.id] = 'Escribe un número válido (por ejemplo 1.234,5).';
      else if (percent && (number < 0 || number > 100)) errors[column.id] = 'Indica un porcentaje entre 0 y 100.';
      else if (column.type === 'rating' && (!Number.isInteger(number) || number < 1 || number > 5)) {
        errors[column.id] = 'La calificación va de 1 a 5.';
      } else values[column.id] = number;
      continue;
    }

    // Texto, selección y fecha (AAAA-MM-DD, sin conversión de zona horaria).
    values[column.id] = raw;
  }

  return { values, errors };
}
