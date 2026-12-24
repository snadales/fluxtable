import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASEROW_PALETTE } from '../colors';

const css = readFileSync(resolve(__dirname, '../../app/globals.css'), 'utf8');

function tokens(selector: ':root' | '.dark') {
  const block = css.match(new RegExp(`^${selector.replace('.', '\\.')} \\{([^}]*)\\}`, 'm'))![1];
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
}

function ratio(a: string, b: string) {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

const surfaces = ['bg', 'surface', 'surface-sunken'];
const pairs: [text: string, background: string][] = [
  ...['ink', 'ink-2', 'ink-3', 'accent', 'accent-strong', 'ok', 'warn', 'error', 'info']
    .flatMap((text) => surfaces.map((bg): [string, string] => [text, bg])),
  ...['accent', 'ok', 'warn', 'error', 'info'].map((name): [string, string] => [name, `${name}-tint`]),
  ['accent-strong', 'accent-tint'],
  ['on-accent', 'accent'],
];

describe('contraste de los tokens (WCAG 1.4.3)', () => {
  for (const [theme, selector] of [['claro', ':root'], ['oscuro', '.dark']] as const) {
    it.each(pairs)(`${theme}: %s sobre %s llega a 4,5:1`, (text, background) => {
      const values = tokens(selector);
      expect(ratio(values[text], values[background])).toBeGreaterThanOrEqual(4.5);
    });
  }

  it.each(Object.values(BASEROW_PALETTE))('la insignia $name llega a 4,5:1', ({ textLight, bgLight }) => {
    expect(ratio(textLight, bgLight)).toBeGreaterThanOrEqual(4.5);
  });
});
