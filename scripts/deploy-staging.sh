#!/usr/bin/env bash
set -euo pipefail
umask 077

runtime_env="${HOME}/forge-staging/runtime.env"
if [[ ! -r "$runtime_env" ]]; then
  echo "Create $runtime_env before deploying." >&2
  exit 1
fi

export FORGE_ENVIRONMENT=production FORGE_WORKSPACE_AUTH_REQUIRED=true
compose=(docker compose --env-file "$runtime_env" -p forge-staging)
"${compose[@]}" config --format json | python3 -c '
import json, sys
from urllib.parse import urlsplit

services = json.load(sys.stdin)["services"]
origin = services["web"]["environment"]["FORGE_CONSOLE_ORIGIN"]
url = urlsplit(origin)
allowed = json.loads(services["api"]["environment"]["FORGE_REVIEWER_ORIGINS"])
if url.scheme != "https" or not url.hostname or origin != f"https://{url.netloc}" or allowed != [origin]:
    sys.exit("Configure one matching HTTPS console and reviewer origin.")
'

if [[ -n $("${compose[@]}" ps --status running -q db) ]]; then
  mkdir -p "$HOME/forge-staging/backups"
  backup=$(mktemp "$HOME/forge-staging/backups/pre-deploy.XXXXXXXX")
  if ! "${compose[@]}" exec -T db pg_dump -U forge -d forge -Fc > "$backup"; then
    rm -f "$backup"
    exit 1
  fi
fi

"${compose[@]}" up --build --wait --wait-timeout 240 web
curl --fail --silent --show-error http://127.0.0.1:3000/api/forge/health/ready
