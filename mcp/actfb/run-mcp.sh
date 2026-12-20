#!/usr/bin/env bash
# Launcher for the actfb MCP server (mcp/actfb). Credentials resolve in order:
#   1. ACTFB_TOKEN                      fixed bearer token
#   2. ACTFB_USERNAME + ACTFB_PASSWORD  already exported
#   3. ACTFB_PASSWORD_FILE              path to a protected password file
#   4. ~/actfb-deploy/.admin-password   canonical local aCTFb deployment
# The repository never contains credentials; both fallbacks are optional.
set -euo pipefail
dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

: "${ACTFB_BASE_URL:=http://127.0.0.1:8080}"
: "${ACTFB_USERNAME:=admin}"
export ACTFB_BASE_URL ACTFB_USERNAME

if [ -z "${ACTFB_TOKEN:-}" ] && [ -z "${ACTFB_PASSWORD:-}" ]; then
  for candidate in "${ACTFB_PASSWORD_FILE:-}" "$HOME/actfb-deploy/.admin-password"; do
    if [ -n "$candidate" ] && [ -r "$candidate" ]; then
      ACTFB_PASSWORD="$(tr -d '\r\n' < "$candidate")"
      export ACTFB_PASSWORD
      break
    fi
  done
fi

exec bun run "$dir/src/index.ts"
