#!/usr/bin/env bash
set -euo pipefail

# deploy.sh
# Use: run this on the Linux target (not in Windows PowerShell). It prepares the app
# for production behind Apache (or any reverse proxy). It expects environment variables
# to be available in /etc/gmod-analytics/env or provided in the shell.

ROOT_DIR="$(cd "$( dirname "${BASH_SOURCE[0]}" )" >/dev/null 2>&1 && pwd)"
echo "Deploy script running from: ${ROOT_DIR}"

# Load environment if present
ENV_FILE="/etc/gmod-analytics/env"
if [ -f "${ENV_FILE}" ]; then
  echo "Loading environment from ${ENV_FILE}"
  # shellcheck disable=SC1090
  set -a
  # support files with VAR=val and comments
  . "${ENV_FILE}"
  set +a
else
  echo "Warning: ${ENV_FILE} not found. Make sure required env vars are set: DATABASE_URL_MOTM, DATABASE_URL_SCORES, STEAM_API_KEY"
fi

echo "1) Install node deps (production)"
cd "${ROOT_DIR}"
npm ci --production

echo "2) Generate Prisma clients for all schemas"
# Generate for main prisma schema
if [ -f "${ROOT_DIR}/prisma/wins.schema.prisma" ]; then
  echo "Generating Prisma client for wins schema..."
  npx prisma generate --schema="${ROOT_DIR}/prisma/wins.schema.prisma"
fi
# Generate for scores schema (separate client)
if [ -f "${ROOT_DIR}/prisma/scores.schema.prisma" ]; then
  echo "Generating Prisma client for scores schema..."
  npx prisma generate --schema="${ROOT_DIR}/prisma/scores.schema.prisma"
fi

echo "3) Build server-side scripts and Next.js app"
# Build scripts only (outputs to dist/)
npm run build:scripts || true

# Build Next.js production (if present)
if [ -f "${ROOT_DIR}/package.json" ]; then
  # prefer an optimized production build if scripts exist
  echo "Running Next.js production build (this may require devDependencies)"
  npm run build || true
fi

echo "4) Optional: copy systemd units and enable timers"
SYSTEMD_DIR="/etc/systemd/system"
if [ -d "${ROOT_DIR}/deploy/systemd" ] && [ -w "${SYSTEMD_DIR}" ]; then
  echo "Installing systemd unit files to ${SYSTEMD_DIR}"
  for f in "${ROOT_DIR}/deploy/systemd"/*; do
    echo "  Installing $(basename "$f")"
    sudo cp -f "$f" "${SYSTEMD_DIR}/$(basename "$f")"
  done
  echo "Reloading systemd daemon and enabling timers"
  sudo systemctl daemon-reload
  # Enable timers if present
  for t in persona-*.timer; do
    if [ -f "${SYSTEMD_DIR}/$t" ]; then
      sudo systemctl enable --now "$t" || true
    fi
  done
else
  echo "Skipping systemd install (no deploy/systemd or insufficient permissions)"
fi

echo "5) Post-deploy notes"
echo " - Ensure Apache is configured as reverse proxy to the Next.js server (or serve static Next.js output)."
echo " - Ensure /etc/gmod-analytics/env exists and contains required env vars, or export them into the service environment."
echo " - If you prefer Docker, build an image from this repo and run behind Apache or a load balancer."

echo "Deploy script finished."
