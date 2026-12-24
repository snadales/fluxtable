#!/bin/bash
# ==============================================================================
# Respaldo diario de FluxTable: base (pg_dump -Fc) y adjuntos, en dos destinos.
# ==============================================================================
# Uso: backup.sh [--modo prueba|llenar|real]   (o BACKUP_MODE; por defecto: prueba)
#   prueba  copia a una carpeta temporal que se borra al terminar; no avisa ni rota
#   llenar  solo muestra qué borraría la rotación
#   real    respaldo verificado en disco local y NAS, con aviso por destino
# Issues: snadales/fluxtable#49, #130
# ==============================================================================
set -Eeuo pipefail
umask 077
# shellcheck source=scripts/respaldo_comun.sh
. "$(dirname "${BASH_SOURCE[0]}")/respaldo_comun.sh"

MODO="${BACKUP_MODE:-prueba}"
while [ $# -gt 0 ]; do
  case "$1" in
    --modo) MODO="${2:-}"; shift; [ $# -eq 0 ] || shift ;;
    --modo=*) MODO="${1#*=}"; shift ;;
    *) echo "Uso: $0 [--modo prueba|llenar|real]" >&2; exit 2 ;;
  esac
done
case "${MODO}" in prueba|llenar|real) ;; *) echo "Modo desconocido: ${MODO}" >&2; exit 2 ;; esac

BACKUP_DIR="${BACKUP_DIR:-${HOME}/docker/fluxtable/backups}"
UPLOADS_DIR="${UPLOADS_DIR:-${HOME}/docker/fluxtable/data/uploads}"
NAS_ROOT="${NAS_ROOT:-/mnt/backups}"
NAS_DIR="${NAS_DIR:-${NAS_ROOT}/zbook-dumps/fluxtable}"
NAS_FSTYPE="${NAS_FSTYPE:-cifs}"
NAS_PAUSA_S="${NAS_PAUSA_S:-20}"
RETENCION_DIAS="${RETENCION_DIAS:-14}"
POSTGRES_USER="${POSTGRES_USER:-fluxtable_user}"
POSTGRES_DB="${POSTGRES_DB:-fluxtable}"
CONTAINER_NAME="${CONTAINER_NAME:-fluxtable-db}"

# Borra lo más antiguo que la retención, pero nunca la copia más reciente de cada tipo.
# Con "simular" solo lista. El nombre lleva la fecha, así que el orden alfabético es cronológico.
rotar() {
  local dir="$1" simular="${2:-}" patron ultimo viejo
  [ -d "${dir}" ] || return 0
  for patron in 'fluxtable_pg_*.dump' 'fluxtable_uploads_*.tar.gz' 'fluxtable_sha256_*.txt'; do
    ultimo="$(find "${dir}" -maxdepth 1 -name "${patron}" | sort | tail -n 1)"
    [ -n "${ultimo}" ] || continue
    while IFS= read -r viejo; do
      [ -n "${viejo}" ] && [ "${viejo}" != "${ultimo}" ] || continue
      if [ -n "${simular}" ]; then log "LLENAR: borraría ${viejo}"; else rm -f -- "${viejo:?}"; fi
    done <<< "$(find "${dir}" -maxdepth 1 -name "${patron}" -mtime "+${RETENCION_DIAS}")"
  done
}

if [ "${MODO}" = llenar ]; then
  log "LLENAR: simulación de la rotación (${RETENCION_DIAS} días); no se copia ni se borra nada."
  rotar "${BACKUP_DIR}" simular
  rotar "${NAS_DIR}" simular
  exit 0
fi

TOKEN_LOCAL="" TOKEN_NAS="" TMP_PRUEBA=""
if [ "${MODO}" = prueba ]; then
  TMP_PRUEBA="$(mktemp -d)"
  BACKUP_DIR="${TMP_PRUEBA}/local"
  NAS_DIR="${TMP_PRUEBA}/nas"
  log "PRUEBA: copia en carpeta temporal. ESTO NO ES UN RESPALDO (use --modo real)."
else
  TOKEN_LOCAL="${KUMA_PUSH_TOKEN-$(token_kuma zbook_kuma_push_fluxtable_backup)}"
  TOKEN_NAS="${KUMA_PUSH_TOKEN_NAS-$(token_kuma zbook_kuma_push_fluxtable_backup_nas)}"
  [ -n "${TOKEN_LOCAL}" ] || log "ERROR: sin monitor propio; los avisos no se enviarán." >&2
  [ -n "${TOKEN_NAS}" ] || log "AVISO: sin monitor propio del NAS; su estado se informa en el monitor principal." >&2
fi

reportado=0
TS=$(date +"%Y%m%d_%H%M%S")
al_salir() {
  local codigo=$?
  if [ "${codigo}" -ne 0 ] && [ "${reportado}" -eq 0 ]; then
    log "ERROR: el respaldo terminó antes de completarse (código ${codigo})." >&2
    push_kuma "${TOKEN_LOCAL}" down respaldo-local-fallido
    push_kuma "${TOKEN_NAS}" down sin-copia-en-nas
  fi
  # Solo los temporales de esta ejecución.
  rm -f -- "${BACKUP_DIR:?}/fluxtable_pg_${TS:?}.dump.tmp" \
    "${BACKUP_DIR:?}/fluxtable_uploads_${TS:?}.tar.gz.tmp" \
    "${BACKUP_DIR:?}/fluxtable_sha256_${TS:?}.txt.tmp"
  [ -z "${TMP_PRUEBA}" ] || rm -rf -- "${TMP_PRUEBA:?}"
}
trap al_salir EXIT

sha() { sha256sum < "$1" | cut -d' ' -f1; }

# Fija permisos 600 y comprueba. Devuelve 1 si el sistema de archivos no los aplica.
permisos_600() {
  chmod 600 "$1" 2>/dev/null || true
  [ "$(stat -c %a "$1")" = 600 ]
}

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

f="${BACKUP_DIR}/fluxtable_pg_${TS}.dump"
log "Iniciando pg_dump (-Fc) de ${POSTGRES_DB} en ${CONTAINER_NAME}..."
docker exec "${CONTAINER_NAME}" pg_dump -U "${POSTGRES_USER}" -Fc "${POSTGRES_DB}" > "${f}.tmp"
[ -s "${f}.tmp" ] || { log "ERROR: dump vacío." >&2; exit 1; }
docker exec -i "${CONTAINER_NAME}" pg_restore -l < "${f}.tmp" >/dev/null 2>&1 || { log "ERROR: dump ilegible." >&2; exit 1; }
mv "${f}.tmp" "${f}"

# Adjuntos: viven fuera de la base (data/uploads), se empaquetan junto a cada dump.
u="${BACKUP_DIR}/fluxtable_uploads_${TS}.tar.gz"
tar -C "${UPLOADS_DIR}" -czf "${u}.tmp" .
tar -tzf "${u}.tmp" >/dev/null
mv "${u}.tmp" "${u}"

s="${BACKUP_DIR}/fluxtable_sha256_${TS}.txt"
(cd "${BACKUP_DIR}" && sha256sum "$(basename "${f}")" "$(basename "${u}")") > "${s}.tmp"
mv "${s}.tmp" "${s}"

for archivo in "${f}" "${u}" "${s}"; do
  permisos_600 "${archivo}" || { log "ERROR: no se pudo dejar en 600 ${archivo}." >&2; exit 1; }
done
SIZE=$(du -h "${f}" | cut -f1)
log "Copia local verificada: ${f} (${SIZE})."
[ "${MODO}" != real ] || rotar "${BACKUP_DIR}"

# Segundo destino: obligatorio, a nombre temporal, comparado con sha256 y renombrado.
copiar_al_nas() {
  local src destino tmp
  if [ "${MODO}" = real ]; then
    # El automontaje CIFS falla a veces al primer acceso: listar lo despierta.
    ls "${NAS_ROOT}/" >/dev/null 2>&1 || return 1
    findmnt -t "${NAS_FSTYPE}" -M "${NAS_ROOT}" >/dev/null || return 1
  fi
  mkdir -p "${NAS_DIR}" || [ -d "${NAS_DIR}" ] || return 1
  for src in "${f}" "${u}" "${s}"; do
    destino="${NAS_DIR}/$(basename "${src}")"
    tmp="${destino}.tmp"
    if ! { cp "${src}" "${tmp}" && [ "$(sha "${src}")" = "$(sha "${tmp}")" ] && mv "${tmp}" "${destino}"; }; then
      rm -f -- "${tmp:?}"
      return 1
    fi
  done
}

nas_ok=0
for intento in 1 2 3; do
  if copiar_al_nas; then nas_ok=1; break; fi
  log "Copia al NAS falló (intento ${intento}/3)." >&2
  [ "${intento}" -eq 3 ] || sleep "${NAS_PAUSA_S}"
done

if [ "${nas_ok}" -ne 1 ]; then
  reportado=1
  if [ -n "${TOKEN_NAS}" ]; then
    push_kuma "${TOKEN_LOCAL}" up "OK_local_${SIZE}"
    push_kuma "${TOKEN_NAS}" down sin-copia-en-nas
  else
    push_kuma "${TOKEN_LOCAL}" down sin-copia-en-nas
  fi
  log "ERROR: sin copia en el NAS; se conserva la local." >&2
  exit 1
fi

sin_600=0
for archivo in "${f}" "${u}" "${s}"; do
  permisos_600 "${NAS_DIR}/$(basename "${archivo}")" || sin_600=1
done
[ "${sin_600}" -eq 0 ] || log "AVISO: el segundo destino no aplica permisos 600; revisar las opciones de montaje." >&2

if [ "${MODO}" = prueba ]; then
  log "PRUEBA correcta: dump y adjuntos copiados y comparados. No se guardó ningún respaldo."
  exit 0
fi

rotar "${NAS_DIR}"
log "Dump y adjuntos en el NAS, con la misma suma sha256."
reportado=1
push_kuma "${TOKEN_LOCAL}" up "OK_${SIZE}"
push_kuma "${TOKEN_NAS}" up "OK_${SIZE}"
[ -n "${TOKEN_LOCAL}" ] || { log "ERROR: respaldo hecho, pero sin monitor propio." >&2; exit 1; }
log "fluxtable: respaldo diario correcto."
