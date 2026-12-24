import { NextResponse } from 'next/server';

export const MAX_CONTENT_LENGTH = 100_000;

/**
 * Separa las notas del registro (`_content` o `content`) de los campos de la tabla.
 * Con `user_field_names=true`, un campo propio llamado «content» tiene prioridad.
 * `_content` y `_version` son nombres reservados y nunca llegan a `data`.
 */
export function takeContent(
  body: Record<string, unknown>,
  fields: { name: string }[],
  userFieldNames: boolean,
) {
  const { _content, _version, ...rest } = body;
  let content = _content;
  if (!(userFieldNames && fields.some((field) => field.name === 'content')) && 'content' in rest) {
    if (content === undefined) content = rest.content;
    delete rest.content;
  }
  if (content === undefined) return { rest };
  if (content !== null && typeof content !== 'string') {
    return { denied: NextResponse.json({ error: 'INVALID_CONTENT', message: 'Las notas deben ser texto.' }, { status: 400 }) };
  }
  if (typeof content === 'string' && content.length > MAX_CONTENT_LENGTH) {
    return { denied: NextResponse.json({ error: 'CONTENT_TOO_LONG', message: 'Las notas superan los 100.000 caracteres.' }, { status: 400 }) };
  }
  return { rest, content: content || null };
}
