# shellcheck shell=bash
# Funciones compartidas por backup.sh y restore_test.sh. No se ejecuta directamente.

KUMA_URL="${KUMA_URL:-http://kuma.lan:3002}"

log() { echo "[$(date +'%F %T')] $*"; }

# Token de push desde 1Password Connect, solo en memoria. Sin ítem alternativo:
# cada monitor es propio de FluxTable. Uso: token_kuma <título del ítem>
token_kuma() {
  OP_ITEM="$1" python3 - <<'PY' 2>/dev/null || true
import json, os, urllib.request, urllib.parse
connect = os.environ.get("OP_CONNECT_HOST", "http://localhost:8080")
vault = "p4hzearyjkqiamoh6fhz3wsufy"
tok_path = os.path.expanduser("~/.config/op-connect/token")
if os.path.exists(tok_path):
    tok = open(tok_path).read().strip()
else:
    tok = ""
    for line in open("/home/snadales/docker/1password/env/op-connect.env"):
        if line.startswith("OP_CONNECT_TOKEN="):
            tok = line.strip().split("=", 1)[1].strip("\"'")
            break

def get(path):
    req = urllib.request.Request(f"{connect}/v1/vaults/{vault}/{path}", headers={"Authorization": f"Bearer {tok}"})
    return json.load(urllib.request.urlopen(req, timeout=5))

title = os.environ["OP_ITEM"]
items = get("items?filter=" + urllib.parse.quote(f'title eq "{title}"'))
if items:
    for f in get(f"items/{items[0]['id']}").get("fields", []):
        if f.get("label") in ["credential", "password"] or f.get("id") in ["credential", "password"]:
            print(f.get("value", ""))
            break
PY
}

# push_kuma <token> <up|down> <mensaje>. La URL va por la entrada estándar para no dejar el token en `ps`.
push_kuma() {
  [ -n "$1" ] || return 0
  printf 'url = "%s/api/push/%s"\n' "${KUMA_URL}" "$1" |
    curl -fsS --max-time 10 -G -K - --data-urlencode "status=$2" --data-urlencode "msg=$3" >/dev/null 2>&1 ||
    log "AVISO: no se pudo avisar al monitor ($2: $3)" >&2
}
