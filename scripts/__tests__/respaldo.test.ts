// Regresión del respaldo (snadales/fluxtable#130): docker, findmnt, cp y curl simulados.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPTS = path.resolve(__dirname, '..');

const FALSOS: Record<string, string> = {
  // exec [-i] contenedor programa argumentos...
  docker: `shift; [ "$1" = -i ] && shift; shift
case "$1" in
  pg_dump) [ -z "$FALLA_DUMP" ] || exit 1; printf 'volcado' ;;
  pg_restore) cat >/dev/null ;;
  psql) sql="\${@: -1}"; case "$sql" in
      *file_size*) echo "5|/app/data/uploads/a.txt" ;;
      *count*) echo 3 ;;
    esac ;;
esac`,
  findmnt: `[ -z "$SIN_NAS" ]`,
  cp: `case "$FALLA_CP" in
  lleno) head -c 2 "$1" > "$2"; echo "No space left on device" >&2; exit 1 ;;
  daña) printf 'otra cosa' > "$2" ;;
  *) exec /bin/cp "$@" ;;
esac`,
  curl: `url=$(cat); estado=""; msg=""
for a in "$@"; do case "$a" in status=*) estado=\${a#status=} ;; msg=*) msg=\${a#msg=} ;; esac; done
token=\${url##*/push/}; echo "\${token%\\"} $estado $msg" >> "$AVISOS"`,
};

// Los scripts usan utilidades GNU (stat -c, sha256sum); corren en zbook y en CI.
describe.runIf(process.platform === 'linux')('respaldo de FluxTable', () => {
  let dir: string;
  let env: Record<string, string>;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'ft-respaldo-'));
    for (const sub of ['bin', 'uploads', 'nas']) mkdirSync(path.join(dir, sub));
    for (const [nombre, cuerpo] of Object.entries(FALSOS)) {
      const ruta = path.join(dir, 'bin', nombre);
      writeFileSync(ruta, `#!/bin/bash\n${cuerpo}\n`);
      chmodSync(ruta, 0o755);
    }
    writeFileSync(path.join(dir, 'uploads', 'a.txt'), 'hola\n');
    env = {
      ...(process.env as Record<string, string>),
      PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
      HOME: dir,
      BACKUP_DIR: path.join(dir, 'local'),
      UPLOADS_DIR: path.join(dir, 'uploads'),
      NAS_ROOT: path.join(dir, 'nas'),
      NAS_PAUSA_S: '0',
      KUMA_URL: 'http://kuma.invalid',
      KUMA_PUSH_TOKEN: 'local',
      KUMA_PUSH_TOKEN_NAS: 'nas',
      AVISOS: path.join(dir, 'avisos'),
    };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const correr = (script: string, args: string[] = [], extra: Record<string, string> = {}) =>
    spawnSync('bash', [path.join(SCRIPTS, script), ...args], { env: { ...env, ...extra } as unknown as NodeJS.ProcessEnv, encoding: 'utf8' });
  const real = (extra: Record<string, string> = {}) => correr('backup.sh', ['--modo', 'real'], extra);
  const avisos = () => (existsSync(env.AVISOS) ? readFileSync(env.AVISOS, 'utf8').trim().split('\n') : []);
  const nas = () => path.join(dir, 'nas', 'zbook-dumps', 'fluxtable');
  const lista = (d: string) => (existsSync(d) ? readdirSync(d).sort() : []);

  it('real: misma suma en los dos destinos, permisos 600 y un aviso por destino', () => {
    const r = real();
    expect(r.status, r.stderr).toBe(0);
    const archivos = lista(env.BACKUP_DIR);
    expect(archivos).toHaveLength(3);
    expect(lista(nas())).toEqual(archivos);
    for (const a of archivos) {
      expect(readFileSync(path.join(nas(), a))).toEqual(readFileSync(path.join(env.BACKUP_DIR, a)));
      expect(statSync(path.join(nas(), a)).mode & 0o777).toBe(0o600);
      expect(statSync(path.join(env.BACKUP_DIR, a)).mode & 0o777).toBe(0o600);
    }
    expect(avisos()).toEqual([expect.stringMatching(/^local up /), expect.stringMatching(/^nas up /)]);
  });

  it('real sin monitores creados: la copia queda en los dos destinos aunque termine en error', () => {
    const r = real({ KUMA_PUSH_TOKEN: '', KUMA_PUSH_TOKEN_NAS: '' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('respaldo hecho, pero sin monitor propio');
    expect(lista(env.BACKUP_DIR)).toHaveLength(3);
    expect(lista(nas())).toEqual(lista(env.BACKUP_DIR));
  });

  it('por defecto es prueba: no deja respaldo ni avisa', () => {
    const r = correr('backup.sh');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain('NO ES UN RESPALDO');
    expect(lista(env.BACKUP_DIR)).toEqual([]);
    expect(avisos()).toEqual([]);
  });

  it.each([
    ['NAS ausente', { SIN_NAS: '1' }],
    ['disco lleno', { FALLA_CP: 'lleno' }],
    ['copia dañada', { FALLA_CP: 'daña' }],
  ])('%s: falla, conserva la local y avisa solo en el monitor del NAS', (_nombre, extra: Record<string, string>) => {
    const r = real(extra);
    expect(r.status).toBe(1);
    expect(lista(env.BACKUP_DIR)).toHaveLength(3);
    expect(lista(nas())).toEqual([]);
    expect(avisos()).toEqual([expect.stringMatching(/^local up /), 'nas down sin-copia-en-nas']);
  });

  it('si falla el volcado avisa en ambos y no deja temporales', () => {
    expect(real({ FALLA_DUMP: '1' }).status).not.toBe(0);
    expect(lista(env.BACKUP_DIR)).toEqual([]);
    expect(avisos()).toEqual(['local down respaldo-local-fallido', 'nas down sin-copia-en-nas']);
  });

  it('la rotación nunca borra la última copia buena; llenar solo lista', () => {
    mkdirSync(nas(), { recursive: true });
    const antiguos = ['fluxtable_pg_20200101_000000.dump', 'fluxtable_pg_20200102_000000.dump'];
    for (const a of antiguos) {
      writeFileSync(path.join(nas(), a), 'x');
      utimesSync(path.join(nas(), a), new Date('2020-01-01'), new Date('2020-01-01'));
    }
    const r = correr('backup.sh', ['--modo', 'llenar']);
    expect(r.stdout).toContain(`borraría ${path.join(nas(), antiguos[0])}`);
    expect(r.stdout).not.toContain(antiguos[1]);
    expect(lista(nas())).toEqual(antiguos);
  });

  it('restauración desde el NAS correcta, y falla con aviso si la copia está dañada', () => {
    expect(real().status).toBe(0);
    const ok = correr('restore_test.sh', [nas()]);
    expect(ok.status, ok.stderr).toBe(0);
    const dump = lista(nas()).find((a) => a.endsWith('.dump'))!;
    writeFileSync(path.join(nas(), dump), 'dañado');
    expect(correr('restore_test.sh', [nas()]).status).not.toBe(0);
    expect(avisos().at(-1)).toBe('local down restauracion-fallida');
  });
});
