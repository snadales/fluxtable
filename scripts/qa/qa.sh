#!/usr/bin/env bash
# Ambiente «Prueba» de FluxTable en zbook (snadales/fluxtable#137).
#   qa.sh levantar <imagen>    crea o cambia la versión en prueba
#   qa.sh reiniciar            borra la base de prueba y repone los datos ficticios
#   qa.sh huella               resumen de los datos (dos reinicios dan el mismo)
#   qa.sh humo                 recorrido corto
#   qa.sh ensayo <nueva> <anterior>   publicación y reversa cronometradas
#   qa.sh estado | detener
# Las claves se leen de 1Password Connect en memoria; no se escriben en disco.
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ESTADO="${QA_STATE_DIR:-$HOME/.local/state/fluxtable-qa}"
LEER="${OP_CONNECT_READ:-$HOME/bin/op-connect-read}"

QA_POSTGRES_PASSWORD="$("$LEER" "op://IA/zbook_fluxtable-qa_postgres/password")"
QA_APP_SECRET="$("$LEER" "op://IA/zbook_fluxtable-qa_app_secret/password")"
QA_PASSWORD="$("$LEER" "op://IA/zbook_fluxtable-qa_usuarios/password")"
export QA_POSTGRES_PASSWORD QA_APP_SECRET QA_PASSWORD

mkdir -p "$ESTADO"
QA_IMAGE="${QA_IMAGE:-$(cat "$ESTADO/imagen" 2>/dev/null || true)}"
export QA_IMAGE="${QA_IMAGE:-fluxtable-app:qa}"

dc() { docker compose -f "$DIR/compose.yaml" "$@"; }
sembrador() { dc exec -T -e QA_PASSWORD app node /app/qa/seed.cjs "$1"; }

levantar() {
  export QA_IMAGE="$1"
  docker image inspect "$QA_IMAGE" >/dev/null
  # El volumen nuevo nace de root; la app corre como el usuario 1001.
  dc run --rm --no-deps -T --user 0 --entrypoint chown app 1001:1001 /app/storage/uploads
  dc up -d --no-build --wait app
  echo "$QA_IMAGE" > "$ESTADO/imagen"
}

ahora() { date +%s.%N; }
segundos() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", b - a }'; }
huella() { sembrador huella; }

ensayo() {
  local nueva="$1" anterior="$2" t0 t1 base despues vuelta
  levantar "$nueva"
  sembrador reiniciar >/dev/null
  levantar "$anterior"
  base="$(huella)"
  echo "datos con la versión anterior ($anterior): $base"

  t0="$(ahora)"; levantar "$nueva"; t1="$(ahora)"
  despues="$(huella)"
  echo "publicación a $nueva: $(segundos "$t0" "$t1") s; datos: $despues"
  [ "$despues" = "$base" ] || { echo "ERROR: la publicación cambió los datos" >&2; return 1; }

  t0="$(ahora)"; levantar "$anterior"; t1="$(ahora)"
  vuelta="$(huella)"
  echo "reversa a $anterior: $(segundos "$t0" "$t1") s; datos: $vuelta"
  [ "$vuelta" = "$base" ] || { echo "ERROR: la reversa cambió los datos" >&2; return 1; }
  sembrador humo
  echo "recorrido corto tras la reversa: correcto"

  levantar "$nueva"
  sembrador humo
  sembrador reiniciar
}

case "${1:-}" in
  levantar) levantar "${2:?falta la imagen}" ;;
  reiniciar) sembrador reiniciar ;;
  huella) huella ;;
  humo) sembrador humo ;;
  ensayo) ensayo "${2:?falta la imagen nueva}" "${3:?falta la imagen anterior}" ;;
  estado) dc ps; curl -fsS "http://127.0.0.1:${QA_PORT:-8197}/api/v1/version"; echo ;;
  detener) dc stop ;;
  *) sed -n '2,10p' "${BASH_SOURCE[0]}"; exit 1 ;;
esac
