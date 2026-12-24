#!/bin/bash
# ==============================================================================
# Deja la tarea programada del respaldo en modo real. Es un paso del despliegue.
# ==============================================================================
# Uso: cron-respaldo.sh [--comprobar|--aplicar]   (por defecto: --comprobar)
#   --comprobar  falla si la línea del respaldo no pide --modo real
#   --aplicar    agrega --modo real, guarda el crontab anterior y vuelve a comprobar
# Se aplica ANTES de actualizar la carpeta del servidor: el backup.sh anterior
# ignora los argumentos, así que la línea nueva sirve antes, después y al revertir.
# Issues: snadales/fluxtable#130, #78
# ==============================================================================
set -Eeuo pipefail
umask 077

RUTA='docker/fluxtable/scripts/backup\.sh'
COPIAS="${CRON_COPIAS:-${HOME}/docker/fluxtable/backups}"

accion="${1:---comprobar}"
case "${accion}" in --comprobar|--aplicar) ;; *) echo "Uso: $0 [--comprobar|--aplicar]" >&2; exit 2 ;; esac

actual="$(crontab -l)" || { echo "ERROR: no se pudo leer el crontab." >&2; exit 1; }

# Líneas activas (no comentadas) que ejecutan el respaldo de FluxTable.
lineas() { printf '%s\n' "$1" | grep -v '^[[:space:]]*#' | grep -E "${RUTA}([[:space:]]|\$)" || true; }
sin_modo_real() { lineas "$1" | grep -Ev "${RUTA}[[:space:]]+--modo[ =]real([[:space:]]|\$)" || true; }

[ -n "$(lineas "${actual}")" ] || { echo "ERROR: el crontab no tiene el respaldo de FluxTable." >&2; exit 1; }

if [ "${accion}" = --aplicar ] && [ -n "$(sin_modo_real "${actual}")" ]; then
  # Solo se agrega donde no hay ningún --modo; otro modo se corrige a mano.
  nuevo="$(printf '%s\n' "${actual}" | sed -E \
    -e '/^[[:space:]]*#/b' -e '/--modo/b' \
    -e "s#(${RUTA})([[:space:]]|\$)#\\1 --modo real\\2#")"
  mkdir -p "${COPIAS}"
  copia="${COPIAS}/crontab.$(date +%Y%m%d_%H%M%S).bak"
  printf '%s\n' "${actual}" > "${copia}"
  printf '%s\n' "${nuevo}" | crontab -
  echo "Crontab actualizado. Anterior guardado en ${copia}"
  actual="$(crontab -l)"
fi

if [ -n "$(sin_modo_real "${actual}")" ]; then
  echo "ERROR: el respaldo programado no pide --modo real: NO actualizar la carpeta del servidor." >&2
  exit 1
fi
echo "OK: el respaldo programado pide --modo real."
