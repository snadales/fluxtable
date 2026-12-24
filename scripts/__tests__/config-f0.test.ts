// Configuración que sale en el primer despliegue de F0 (snadales/fluxtable#138).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config.mjs';

const DIRECCION_INTERNA = /(^|[^\d.])(10\.\d+|127\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+|localhost|\.lan\b/;

describe('configuración de F0', () => {
  it('ninguna cabecera configurada trae una dirección interna', async () => {
    const reglas = await nextConfig.headers!();
    const valores = reglas.flatMap((r) => r.headers.map((h) => h.value));
    expect(valores.length).toBeGreaterThan(0);
    expect(valores.filter((v) => DIRECCION_INTERNA.test(v))).toEqual([]);
  });

  it('la aplicación tiene límites de CPU, memoria y procesos', () => {
    const compose = readFileSync(path.resolve(__dirname, '../../compose.yaml'), 'utf8');
    const app = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\nnetworks:'));
    const limites = app.slice(app.indexOf('limits:'), app.indexOf('reservations:'));
    expect(limites).toMatch(/cpus: "2\.0"/);
    expect(limites).toMatch(/memory: 1024M/);
    expect(limites).toMatch(/pids: 256/);
  });
});
