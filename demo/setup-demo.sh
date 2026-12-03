#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VENV_DIR="$SCRIPT_DIR/.venv"

command -v docker >/dev/null 2>&1 || { echo "Docker is not installed."; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "python3 is not installed."; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "npm is not installed."; exit 1; }

if ! python3 -m venv --help >/dev/null 2>&1; then
  echo "python3-venv is required. Install it with: sudo apt install python3-venv"
  exit 1
fi

echo "Setting up demo Python environment..."
python3 -m venv "$VENV_DIR"
"$VENV_DIR/bin/python3" -m pip install -r "$SCRIPT_DIR/requirements.txt"

echo "Installing frontend dependencies..."
cd "$PROJECT_DIR/frontend"
npm install --legacy-peer-deps

echo "Preparing Docker images for offline demo use..."
cd "$PROJECT_DIR"
docker compose pull hivemq postgres
docker compose build backend

echo
echo "Demo setup complete."
echo "Before the advisor demo, upload firmware with #define DEMO_MODE 1."
echo "Then run: ./demo/start-demo.sh"
