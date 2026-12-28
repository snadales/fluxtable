#!/usr/bin/env bash
# Activa (o quita con --off) `permissions.schema` en UN token de API existente.
# El token llega por stdin y solo se usa su SHA-256; nunca se imprime ni se guarda.
#   <lector del secreto> | scripts/token-schema.sh [--off]
set -euo pipefail

value=true
[[ ${1:-} == --off ]] && value=false
token=''
IFS= read -r token || true
[[ -n $token ]] || { echo 'ERROR: falta el token por stdin' >&2; exit 1; }
hash=$(printf '%s' "$token" | sha256sum | cut -d' ' -f1)
unset token

result=$(docker exec -i "${DB_CONTAINER:-fluxtable-db}" \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -qtA -v ON_ERROR_STOP=1 -v hash="$1" -v value="$2"' sh "$hash" "$value" <<'SQL'
UPDATE api_tokens SET permissions = jsonb_set(permissions, '{schema}', :'value'::jsonb)
WHERE token_hash = :'hash' RETURNING name, prefix, permissions;
SQL
)
[[ -n $result ]] || { echo 'ERROR: ningún token coincide; no se cambió nada' >&2; exit 1; }
echo "OK: $result"
