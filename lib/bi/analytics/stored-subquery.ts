/**
 * Subconsultas guardadas en tarjetas (snadales/fluxtable#191). Una tarjeta puede guardar como origen
 * `(SELECT …) AS alias`. Ese texto solo se toma de la base, nunca del navegador, y aun así debe
 * cumplir una lista de lo permitido: que esté guardado no lo hace confiable.
 */
type Token = { kind: 'name' | 'quoted' | 'string' | 'number' | 'symbol'; text: string };

const LEXER = /([ \t\n\r\f\v]+)|('(?:[^']|'')*')|"((?:[^"\x00]|"")+)"|([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)|(\d+(?:\.\d+)?|\.\d+)|(::|[-+*/<>=~!%|&^(),.[\]:])/y;

/** Palabras del lenguaje que pueden preceder a un paréntesis sin ser una llamada. */
const KEYWORDS = new Set(`select from join lateral on using where and or not in exists any all some as
  over partition by order group having union except intersect distinct case when then else values filter
  within limit offset between like ilike is numeric decimal varchar char interval timestamp time`.split(/\s+/));

/** Funciones puras de cálculo, texto y fechas. Ninguna lee archivos, configuración ni ejecuta SQL. */
const FUNCTIONS = new Set(`abs avg bool_and bool_or btrim cast ceil ceiling char_length coalesce concat
  concat_ws count date_part date_trunc dense_rank extract first_value floor greatest initcap lag last_value
  lead least left length lower ltrim max min mod nullif percentile_cont position rank replace right round
  row_number rtrim split_part stddev strpos substr substring sum to_char to_date to_number to_timestamp
  translate trim trunc upper`.split(/\s+/));

const FORBIDDEN_NAMES = new Set(['public', 'information_schema', 'into', 'recursive']);

function tokenize(text: string): Token[] | null {
  const tokens: Token[] = [];
  LEXER.lastIndex = 0;
  let previousEnd = -1;
  while (LEXER.lastIndex < text.length) {
    const start = LEXER.lastIndex;
    const found = LEXER.exec(text);
    if (!found) return null; // `;`, `$`, `\`, comillas sin cerrar o cualquier carácter no previsto
    const [, space, string, quoted, name, number, symbol] = found;
    if (space !== undefined) continue;
    const previous = tokens[tokens.length - 1];
    const joined = previousEnd === start;
    // Prefijos que cambian cómo se lee el literal: E'…', B'…', U&"…".
    if ((string ?? quoted) !== undefined && joined && previous.kind !== 'symbol') return null;
    if ((string ?? quoted) !== undefined && joined && previous.text === '&') return null;
    // Comentarios: ocultarían texto a este análisis.
    if (joined && ((previous.text === '-' && symbol === '-') || (previous.text === '/' && symbol === '*'))) return null;
    if (string !== undefined) tokens.push({ kind: 'string', text: string });
    else if (quoted !== undefined) tokens.push({ kind: 'quoted', text: quoted.replaceAll('""', '"') });
    else if (name !== undefined) tokens.push({ kind: 'name', text: name.toLowerCase() });
    else if (number !== undefined) tokens.push({ kind: 'number', text: number });
    else tokens.push({ kind: 'symbol', text: symbol });
    previousEnd = LEXER.lastIndex;
  }
  return tokens;
}

export interface StoredSubquery {
  /** Vistas `bi_views` que lee, sin el esquema. */
  views: string[];
  /** Nombres usados como `nombre.algo`; ninguno puede ser un esquema de la base. */
  qualifiers: string[];
}

/** Analiza `(SELECT …) [AS] alias`. Devuelve `null` si contiene algo fuera de lo permitido. */
export function parseStoredSubquery(text: unknown): StoredSubquery | null {
  if (typeof text !== 'string' || text.length > 50_000) return null;
  // `$1` dentro de un literal se confundiría con los parámetros al armar la consulta.
  if (/\$\d/.test(text)) return null;
  const tokens = tokenize(text);
  if (!tokens || tokens[0]?.text !== '(' || tokens[1]?.kind !== 'name' || tokens[1].text !== 'select') return null;

  const isName = (t?: Token) => t?.kind === 'name' || t?.kind === 'quoted';
  const isSymbol = (t: Token | undefined, text: string) => t?.kind === 'symbol' && t.text === text;
  const views = new Set<string>();
  const qualifiers = new Set<string>();
  let depth = 0;
  let end = -1;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (isSymbol(token, '(')) depth++;
    if (isSymbol(token, ')') && --depth === 0) { end = i; break; }
    if (!isName(token)) continue;

    const name = token.text;
    // PostgreSQL recorta los nombres a 63 bytes: uno más largo nombraría a otro objeto que el comprobado.
    if (Buffer.byteLength(name) > 63) return null;
    if (name.toLowerCase().startsWith('pg_') || FORBIDDEN_NAMES.has(name.toLowerCase())) return null;
    const next = tokens[i + 1];
    if (isSymbol(next, '.')) {
      if (name === 'bi_views') {
        const view = tokens[i + 2];
        if (!isName(view) || isSymbol(tokens[i + 3], '.') || isSymbol(tokens[i + 3], '(')) return null;
        views.add(view.text);
      } else {
        qualifiers.add(name);
      }
    } else if (name === 'bi_views') {
      return null;
    }
    if (isSymbol(next, '(')) {
      const previous = tokens[i - 1];
      const columnAliases = previous?.kind === 'name' && previous.text === 'as' && !isSymbol(tokens[i - 2], '.');
      const qualified = isSymbol(previous, '.');
      const known = token.kind === 'name' && !qualified && (KEYWORDS.has(name) || FUNCTIONS.has(name));
      if (!columnAliases && !known) return null;
    }
  }

  // Una sola subconsulta y su alias, sin nada más detrás.
  const rest = end < 0 ? [] : tokens.slice(end + 1);
  if (rest[0]?.kind === 'name' && rest[0].text === 'as') rest.shift();
  if (rest.length !== 1 || !isName(rest[0]) || (rest[0].kind === 'name' && KEYWORDS.has(rest[0].text))) return null;
  if (views.size === 0) return null;
  return { views: [...views], qualifiers: [...qualifiers] };
}
