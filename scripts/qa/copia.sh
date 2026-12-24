#!/usr/bin/env bash
# Prueba de restauración y migración sobre una COPIA aislada del respaldo (snadales/fluxtable#137, #83).
# Red sin salida y sin puertos, sin llaves de producción, webhooks desactivados. La copia se borra al salir.
#   copia.sh <respaldo.dump> <imagen_nueva> <imagen_anterior>
set -euo pipefail

DUMP="${1:?falta el archivo .dump}"; NUEVA="${2:?falta la imagen nueva}"; ANTERIOR="${3:?falta la imagen anterior}"
P="fluxtable-copia-$$"
CLAVE="$(openssl rand -hex 24)"
export PGPASSWORD="$CLAVE" POSTGRES_PASSWORD="$CLAVE"

limpiar() {
  docker rm -f -v "$P-app" "$P-db" >/dev/null 2>&1 || true
  docker network rm "$P" >/dev/null 2>&1 || true
  echo "copia eliminada: contenedores, volumen y red $P"
}
trap limpiar EXIT

ahora() { date +%s.%N; }
segundos() { awk -v a="$1" -v b="$2" 'BEGIN { printf "%.1f", b - a }'; }
sql() { docker exec -i "$P-db" psql -v ON_ERROR_STOP=1 -qtAX -U copia -d copia "$@"; }

conteos() {
  sql -c "SELECT string_agg(format('SELECT %L AS t, count(*) AS n FROM public.%I', tablename, tablename), ' UNION ALL ' ORDER BY tablename) FROM pg_tables WHERE schemaname='public'" \
    | { read -r q; sql -c "$q ORDER BY 1"; }
}
# Huella de los datos que ya existían (registros y campos), sin columnas que agregue la migración.
huella() {
  sql -c "SELECT md5(coalesce((SELECT string_agg(id::text || data::text || version::text, '' ORDER BY id) FROM records), '') || coalesce((SELECT string_agg(id::text || name || type, '' ORDER BY id) FROM fields), ''))"
}
migraciones() { sql -c "SELECT count(*) FROM drizzle.__drizzle_migrations"; }
# Todas las vistas de los dashboards deben seguir abriendo.
vistas() { sql -c "SELECT format('SELECT count(*) FROM bi_views.%I', viewname) FROM pg_views WHERE schemaname='bi_views'" | while read -r q; do sql -c "$q" </dev/null >/dev/null; echo .; done | wc -l | tr -d ' '; }
esquema() { sql -c "SELECT count(*) || ' columnas' FROM information_schema.columns WHERE table_schema='public'"; }

app() {
  docker rm -f "$P-app" >/dev/null 2>&1 || true
  DATABASE_URL="postgresql://copia:$CLAVE@$P-db:5432/copia" APP_SECRET="$CLAVE" \
    docker run -d --name "$P-app" --network "$P" --memory 768m --cpus 1 \
    -e DATABASE_URL -e APP_SECRET -e NODE_ENV=production "$1" >/dev/null
  for _ in $(seq 1 60); do
    docker exec "$P-app" wget -q --spider http://127.0.0.1:3000/api/v1/salud 2>/dev/null && return 0
    sleep 1
  done
  docker logs --tail 30 "$P-app" >&2
  return 1
}

docker network create --internal "$P" >/dev/null
docker run -d --name "$P-db" --network "$P" --memory 512m --cpus 1 \
  -e POSTGRES_USER=copia -e POSTGRES_DB=copia -e POSTGRES_PASSWORD postgres:16-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$P-db" pg_isready -q -h 127.0.0.1 -U copia && break; sleep 1; done

t0="$(ahora)"
docker exec -i "$P-db" pg_restore --no-owner --no-privileges --exit-on-error -U copia -d copia < "$DUMP"
t1="$(ahora)"
echo "restauración: $(segundos "$t0" "$t1") s"
# Antes de levantar la app: nada que pueda avisar hacia afuera.
sql <<'SQL'
DO $$ BEGIN
  IF to_regclass('public.webhooks') IS NOT NULL THEN UPDATE public.webhooks SET is_active = false; END IF;
  IF to_regclass('public.bi_alerts') IS NOT NULL THEN UPDATE public.bi_alerts SET is_active = false, webhook_url = NULL; END IF;
  IF to_regclass('public.webhook_deliveries') IS NOT NULL THEN DELETE FROM public.webhook_deliveries; END IF;
END $$;
SQL
antes="$(conteos)"; h_antes="$(huella)"; e_antes="$(esquema)"
echo "antes de migrar: $e_antes; $(migraciones) migraciones; $(vistas) vistas BI; huella $h_antes"
echo "$antes"

t0="$(ahora)"; app "$NUEVA"; t1="$(ahora)"
despues="$(conteos)"; h_despues="$(huella)"
echo "versión nueva ($NUEVA) arriba con migraciones: $(segundos "$t0" "$t1") s; $(esquema); $(migraciones) migraciones; $(vistas) vistas BI; huella $h_despues"
echo "diferencias de conteos (antes < > después):"
diff <(echo "$antes") <(echo "$despues") || true
docker logs "$P-app" 2>&1 | grep -iE "migra|error" | head -20 || true

t0="$(ahora)"; app "$ANTERIOR"; t1="$(ahora)"
h_vuelta="$(huella)"
echo "reversa ($ANTERIOR) sobre la copia migrada: $(segundos "$t0" "$t1") s; huella $h_vuelta"
diff <(echo "$despues") <(conteos) && echo "conteos iguales tras la reversa"
docker logs "$P-app" 2>&1 | grep -ciE "error" || true
[ "$h_antes" = "$h_despues" ] && [ "$h_antes" = "$h_vuelta" ] && echo "RESULTADO: datos iguales antes, después y tras la reversa"
