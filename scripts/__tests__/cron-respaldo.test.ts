// El despliegue no puede dejar sin respaldo (snadales/fluxtable#130): crontab simulado.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = path.resolve(__dirname, '..', 'cron-respaldo.sh');
const LINEA = '30 2 * * * /home/u/docker/fluxtable/scripts/backup.sh >> /home/u/docker/fluxtable/backups/backup.log 2>&1';
const REAL = LINEA.replace('backup.sh', 'backup.sh --modo real');
const AJENAS = [
  '# 0 1 * * * /home/u/docker/fluxtable/scripts/backup.sh',
  '0 3 * * * /home/u/docker/otro/scripts/backup.sh',
  '50 4 * * 0 /home/u/docker/fluxtable/scripts/restore_test.sh',
];

describe('cron-respaldo.sh', () => {
  let dir: string;
  let tabla: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ft-cron-'));
    tabla = path.join(dir, 'crontab.txt');
    const falso = path.join(dir, 'crontab');
    writeFileSync(falso, '#!/bin/bash\nif [ "$1" = -l ]; then cat "$TABLA"; else cat > "$TABLA"; fi\n');
    chmodSync(falso, 0o755);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const correr = (lineas: string[], accion: string) => {
    writeFileSync(tabla, `${lineas.join('\n')}\n`);
    return spawnSync('bash', [SCRIPT, accion], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, TABLA: tabla, CRON_COPIAS: path.join(dir, 'copias') },
      encoding: 'utf8',
    });
  };
  const leer = () => readFileSync(tabla, 'utf8').trimEnd().split('\n');

  it('comprobar falla con la línea de producción actual y no la cambia', () => {
    const r = correr([...AJENAS, LINEA], '--comprobar');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('NO actualizar');
    expect(leer()).toEqual([...AJENAS, LINEA]);
  });

  it('aplicar agrega --modo real solo al respaldo de FluxTable y guarda el anterior', () => {
    const r = correr([...AJENAS, LINEA], '--aplicar');
    expect(r.status, r.stderr).toBe(0);
    expect(leer()).toEqual([...AJENAS, REAL]);
    const [copia] = readdirSync(path.join(dir, 'copias'));
    expect(readFileSync(path.join(dir, 'copias', copia), 'utf8')).toContain(LINEA);
  });

  it('aplicar es repetible', () => {
    const r = correr([REAL], '--aplicar');
    expect(r.status, r.stderr).toBe(0);
    expect(leer()).toEqual([REAL]);
  });

  it.each([
    ['sin línea de respaldo', AJENAS],
    ['en otro modo', [LINEA.replace('backup.sh', 'backup.sh --modo prueba')]],
  ])('%s: falla sin tocar el crontab', (_nombre, lineas) => {
    expect(correr(lineas, '--aplicar').status).toBe(1);
    expect(leer()).toEqual(lineas);
  });
});
