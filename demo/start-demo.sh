#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VENV_PYTHON="$SCRIPT_DIR/.venv/bin/python3"
BRIDGE_PID_FILE="$SCRIPT_DIR/.bridge.pid"
FRONTEND_PID_FILE="$SCRIPT_DIR/.frontend.pid"
BRIDGE_LOG="$SCRIPT_DIR/bridge.log"
FRONTEND_LOG="$SCRIPT_DIR/frontend.log"

find_serial_device() {
  if [[ -n "${ESP32_SERIAL_DEVICE:-}" ]]; then
    printf '%s\n' "$ESP32_SERIAL_DEVICE"
    return
  fi

  local device
  for device in /dev/ttyUSB0 /dev/ttyUSB1 /dev/ttyACM0 /dev/ttyACM1; do
    if [[ -e "$device" ]]; then
      printf '%s\n' "$device"
      return
    fi
  done

  return 1
}

stop_pid_file() {
  local pid_file="$1"
  if [[ -f "$pid_file" ]]; then
    local pid
    pid="$(cat "$pid_file")"
    if kill -0 "$pid" 2>/dev/null; then
      kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
      sleep 1
    fi
    rm -f "$pid_file"
  fi
}

command -v docker >/dev/null 2>&1 || { echo "Docker is not installed."; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "npm is not installed."; exit 1; }
command -v curl >/dev/null 2>&1 || { echo "curl is not installed."; exit 1; }
command -v setsid >/dev/null 2>&1 || { echo "setsid is not installed."; exit 1; }
command -v stty >/dev/null 2>&1 || { echo "stty is not installed."; exit 1; }
command -v timeout >/dev/null 2>&1 || { echo "timeout is not installed."; exit 1; }

if ! docker info >/dev/null 2>&1; then
  echo "Docker is installed but the Docker daemon is not running."
  exit 1
fi

# Remove the old Docker USB bridge if this project was previously run with it.
# The host bridge is now the only process that should own the ESP32 serial port.
if docker ps -a --format "{{.Names}}" | grep -qx "smarthome-serial-bridge"; then
  echo "Removing old Docker serial bridge..."
  docker rm -f smarthome-serial-bridge >/dev/null
fi

if [[ ! -x "$VENV_PYTHON" ]]; then
  echo "Demo Python environment is not set up."
  echo "Run this once while online: ./demo/setup-demo.sh"
  exit 1
fi

if [[ ! -d "$PROJECT_DIR/frontend/node_modules" ]]; then
  echo "Frontend dependencies are missing."
  echo "Run this once while online: ./demo/setup-demo.sh"
  exit 1
fi

# Clean up host processes from a previous demo run before checking the serial port.
stop_pid_file "$BRIDGE_PID_FILE"
stop_pid_file "$FRONTEND_PID_FILE"

SERIAL_DEVICE="$(find_serial_device || true)"
if [[ -z "$SERIAL_DEVICE" ]]; then
  echo "ESP32 serial device was not found. Plug in the ESP32 and try again."
  exit 1
fi

if command -v fuser >/dev/null 2>&1 && fuser "$SERIAL_DEVICE" >/dev/null 2>&1; then
  echo "$SERIAL_DEVICE is already in use."
  echo "Close Arduino Serial Monitor and any cat/screen/minicom process, then try again."
  exit 1
fi

echo "Preparing ESP32 serial port..."
# This matches the known-good manual Ubuntu serial test and prevents the TTY
# driver from using modem-control hangups/flow control on the ESP32 USB link.
stty -F "$SERIAL_DEVICE" 115200 raw -echo

cd "$PROJECT_DIR"
echo "Starting MQTT, PostgreSQL, and backend..."
docker compose up -d

echo "Waiting for backend health..."
backend_ready=0
for _ in $(seq 1 30); do
  if curl -fsS http://localhost:3000/api/health >/dev/null 2>&1; then
    backend_ready=1
    break
  fi
  sleep 1
done

if [[ "$backend_ready" -ne 1 ]]; then
  echo "Backend did not become healthy."
  docker compose ps
  exit 1
fi

: > "$BRIDGE_LOG"
echo "Starting USB bridge on $SERIAL_DEVICE..."
MQTT_HOST=localhost \
MQTT_PORT=1883 \
SERIAL_PORT="$SERIAL_DEVICE" \
SERIAL_BAUD=115200 \
nohup setsid "$VENV_PYTHON" "$SCRIPT_DIR/usb_mqtt_bridge.py" > "$BRIDGE_LOG" 2>&1 &
echo $! > "$BRIDGE_PID_FILE"

bridge_ready=0
for _ in $(seq 1 25); do
  if grep -q "Telemetry forwarding started" "$BRIDGE_LOG" 2>/dev/null; then
    bridge_ready=1
    break
  fi

  if ! kill -0 "$(cat "$BRIDGE_PID_FILE")" 2>/dev/null; then
    break
  fi

  sleep 1
done

if [[ "$bridge_ready" -ne 1 ]]; then
  echo "USB bridge did not receive valid telemetry."
  echo "Bridge log:"
  tail -n 20 "$BRIDGE_LOG" || true
  stop_pid_file "$BRIDGE_PID_FILE"
  echo
  echo "Direct serial check (you should see DEMO_TELEMETRY lines):"
  stty -F "$SERIAL_DEVICE" 115200 raw -echo || true
  timeout 6 cat "$SERIAL_DEVICE" 2>/dev/null | head -n 5 || true
  exit 1
fi

: > "$FRONTEND_LOG"
echo "Starting React frontend..."
cd "$PROJECT_DIR/frontend"
nohup setsid npm run dev -- --host 127.0.0.1 --port 5173 --strictPort > "$FRONTEND_LOG" 2>&1 &
echo $! > "$FRONTEND_PID_FILE"

frontend_ready=0
for _ in $(seq 1 20); do
  if curl -fsS http://localhost:5173 >/dev/null 2>&1; then
    frontend_ready=1
    break
  fi
  sleep 1
done

if [[ "$frontend_ready" -ne 1 ]]; then
  echo "Frontend did not start."
  tail -n 20 "$FRONTEND_LOG" || true
  stop_pid_file "$FRONTEND_PID_FILE"
  stop_pid_file "$BRIDGE_PID_FILE"
  exit 1
fi

echo
echo "Demo is ready."
echo "Dashboard: http://localhost:5173"
echo "Backend:   http://localhost:3000/api/health"
echo "USB:       $SERIAL_DEVICE"
echo
echo "To stop everything: ./demo/stop-demo.sh"
