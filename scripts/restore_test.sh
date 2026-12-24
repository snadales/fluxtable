#!/bin/bash
# ==============================================================================
# Verificación de integridad y restauración de FluxTable.
# ==============================================================================
# Restaura el respaldo más reciente en una base temporal, compara los conteos con
# producción, comprueba cada adjunto (existencia y tamaño) y elimina la base
# temporal. Cualquier error termina con falla y avisa al monitor propio.
# Uso: restore_test.sh [carpeta]  (por defecto la local; acepta la del NAS)
# Issues: snadales/fluxtable#49, #130
# ==============================================================================
set -Eeuo pipefail
umask 077
# shellcheck source=scripts/respaldo_comun.sh
. "$(dirname "${BASH_SOURCE[0]}")/respaldo_comun.sh"

BACKUP_DIR="${1:-${HOME}/docker/fluxtable/backups}"
CONTAINER_NAME="${CONTAINER_NAME:-fluxtable-db}"
POSTGRES_USER="${POSTGRES_USER:-fluxtable_user}"
POSTGRES_DB="${POSTGRES_DB:-fluxtable}"
TEST_DB="${TEST_DB:-fluxtable_restoretest}"

sql() { docker exec -i "${CONTAINER_NAME}" psql -U "${POSTGRES_USER}" -v ON_ERROR_STOP=1 -d "$1" -tAc "$2"; }

tmpd="" creada=0
al_salir() {
  local codigo=$?
  [ "${creada}" -eq 0 ] || sql postgres "DROP DATABASE IF EXISTS ${TEST_DB};" >/dev/null 2>&1 ||
    log "AVISO: no se pudo eliminar la base temporal ${TEST_DB}." >&2
  [ -z "${tmpd}" ] || rm -rf -- "${tmpd:?}"
  if [ "${codigo}" -ne 0 ]; then
    log "ERROR: la verificación de restauración falló (código ${codigo})." >&2
    push_kuma "${KUMA_PUSH_TOKEN-$(token_kuma zbook_kuma_push_fluxtable_backup)}" down restauracion-fallida
  fi
}
trap al_salir EXIT

[ "${TEST_DB}" != "${POSTGRES_DB}" ] || { log "ERROR: la base de prueba no puede ser la de producción." >&2; exit 1; }

log "Iniciando verificación de restauración..."
dump="$(find "${BACKUP_DIR}/" -maxdepth 1 -name 'fluxtable_pg_*.dump' | sort | tail -n 1)"
[ -n "${dump}" ] && [ -s "${dump}" ] || { log "ERROR: no hay dump en ${BACKUP_DIR}." >&2; exit 1; }
ts="$(basename "${dump}" .dump)"; ts="${ts#fluxtable_pg_}"
u="${BACKUP_DIR}/fluxtable_uploads_${ts}.tar.gz"
s="${BACKUP_DIR}/fluxtable_sha256_${ts}.txt"
log "Dump seleccionado: ${dump}"

if [ -f "${s}" ]; then
  (cd "${BACKUP_DIR}" && sha256sum --quiet -c "$(basename "${s}")") || { log "ERROR: la copia no coincide con su sha256." >&2; exit 1; }
  log " - sha256 correcto"
else
  log "AVISO: este respaldo no tiene archivo de sumas sha256."
fi

sql postgres "DROP DATABASE IF EXISTS ${TEST_DB};" >/dev/null
sql postgres "CREATE DATABASE ${TEST_DB};" >/dev/null
creada=1
docker exec -i "${CONTAINER_NAME}" pg_restore -U "${POSTGRES_USER}" -d "${TEST_DB}" --no-owner --exit-on-error < "${dump}" >/dev/null

DISCREPANCIA=0
for tbl in workspaces bases tables fields records bi_dashboards bi_cards record_attachments; do
  prod="$(sql "${POSTGRES_DB}" "SELECT count(*) FROM ${tbl};")"
  rest="$(sql "${TEST_DB}" "SELECT count(*) FROM ${tbl};")"
  if [ "${prod}" != "${rest}" ]; then
    log "Discrepancia en ${tbl}: prod=${prod}, restore=${rest}" >&2
    DISCREPANCIA=1
  else
    log " - ${tbl}: ${prod} registros (OK)"
  fi
done

tmpd="$(mktemp -d)"
tar -C "${tmpd}" -xzf "${u}" || { log "ERROR: paquete de adjuntos ilegible: ${u}" >&2; exit 1; }
lista="$(sql "${TEST_DB}" "SELECT file_size || '|' || storage_path FROM record_attachments;")"
refs=0 malos=0
while IFS='|' read -r tamano ruta; do
  [ -n "${ruta}" ] || continue
  refs=$((refs + 1))
  archivo="${tmpd}/$(basename "${ruta}")"
  if ! { [ -f "${archivo}" ] && [ "$(($(wc -c < "${archivo}")))" = "${tamano}" ]; }; then
    malos=$((malos + 1))
  fi
done <<< "${lista}"
log " - adjuntos: ${refs} referenciados, ${malos} faltantes o con tamaño distinto"
[ "${malos}" -eq 0 ] || DISCREPANCIA=1

[ "${DISCREPANCIA}" -eq 0 ] || exit 1
log "fluxtable: verificación de restauración correcta."
