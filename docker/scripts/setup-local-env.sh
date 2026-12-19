#!/usr/bin/env bash
set -euo pipefail

FORCE=false
WEB_PORT="${WEB_PORT:-8080}"

for arg in "$@"; do
  case "$arg" in
    --force)
      FORCE=true
      ;;
    --port=*)
      WEB_PORT="${arg#--port=}"
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
TEMPLATE_PATH="${REPO_ROOT}/.env.docker.example"
OUTPUT_PATH="${REPO_ROOT}/.env.docker"

if [[ ! -f "${TEMPLATE_PATH}" ]]; then
  echo "Missing template file: ${TEMPLATE_PATH}" >&2
  exit 1
fi

if [[ -f "${OUTPUT_PATH}" && "${FORCE}" != "true" ]]; then
  echo "Preserving existing .env.docker (pass --force to regenerate)."
  exit 0
fi

generate_hex() {
  local byte_count="$1"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "${byte_count}"
  elif command -v node >/dev/null 2>&1; then
    node -e "process.stdout.write(require('node:crypto').randomBytes(${byte_count}).toString('hex'))"
  else
    od -An -tx1 -N "${byte_count}" /dev/urandom | tr -d ' \n'
  fi
}

JWT_SECRET="$(generate_hex 48)"
MONGO_ROOT_PASSWORD="$(generate_hex 24)"
MONGO_APP_PASSWORD="$(generate_hex 24)"

umask 077
sed \
  -e "s|WEB_PORT=8080|WEB_PORT=${WEB_PORT}|g" \
  -e "s|CLIENT_URL=http://127\.0\.0\.1:8080|CLIENT_URL=http://127.0.0.1:${WEB_PORT}|g" \
  -e "s|JWT_SECRET=CHANGE_ME_GENERATE_WITH_SETUP_SCRIPT_MINIMUM_64_HEX_CHARACTERS|JWT_SECRET=${JWT_SECRET}|g" \
  -e "s|MONGO_INITDB_ROOT_PASSWORD=CHANGE_ME_ROOT_PASSWORD|MONGO_INITDB_ROOT_PASSWORD=${MONGO_ROOT_PASSWORD}|g" \
  -e "s|MONGO_APP_PASSWORD=CHANGE_ME_APP_PASSWORD|MONGO_APP_PASSWORD=${MONGO_APP_PASSWORD}|g" \
  -e "s|MONGODB_URI=mongodb://infralens_app:CHANGE_ME_APP_PASSWORD@mongo:27017/infralens_prod?authSource=infralens_prod|MONGODB_URI=mongodb://infralens_app:${MONGO_APP_PASSWORD}@mongo:27017/infralens_prod?authSource=infralens_prod|g" \
  "${TEMPLATE_PATH}" > "${OUTPUT_PATH}"

chmod 600 "${OUTPUT_PATH}"

echo "Generated .env.docker with fresh random credentials (secret values omitted)."
echo "Configured host endpoint: http://127.0.0.1:${WEB_PORT}"
