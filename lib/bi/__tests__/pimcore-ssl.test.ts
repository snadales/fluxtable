import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pimcoreSslOptions } from '../connectors/pool-manager';

describe('pimcoreSslOptions', () => {
  it('sin PIMCORE_DB_SSL_CA no usa TLS', () => {
    expect(pimcoreSslOptions({})).toBeUndefined();
  });

  it('con PIMCORE_DB_SSL_CA exige TLS verificado con ese certificado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pim-ca-'));
    const ruta = join(dir, 'ca.crt');
    writeFileSync(ruta, 'CERT-DE-PRUEBA');
    expect(pimcoreSslOptions({ PIMCORE_DB_SSL_CA: ruta })).toEqual({ ca: 'CERT-DE-PRUEBA', rejectUnauthorized: true });
  });

  it('falla en vez de degradar a texto plano si el certificado no existe', () => {
    expect(() => pimcoreSslOptions({ PIMCORE_DB_SSL_CA: '/no/existe.crt' })).toThrow();
  });
});
