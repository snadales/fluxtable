/** Identifica exclusivamente una infracción de los índices de campos únicos de FT-6. */
export function uniqueFieldConflict(error: unknown): string | null {
  let cause = error;
  const seen = new Set<object>();
  while (typeof cause === 'object' && cause !== null && !seen.has(cause)) {
    seen.add(cause);
    const candidate = cause as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (candidate.code === '23505' && typeof candidate.constraint === 'string') {
      const id = /^ft_row_unique_([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/.exec(
        candidate.constraint
      );
      if (id) return id.slice(1).join('-');
    }
    cause = candidate.cause;
  }
  return null;
}
