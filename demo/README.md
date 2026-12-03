# Smart Home USB Demo

Demo mode runs the ESP32 over USB, so the ESP32 does not need WiFi.

```text
Sensors -> ESP32 -> USB -> Ubuntu -> MQTT -> Backend -> PostgreSQL -> React
```

## One-time setup

Upload the ESP32 firmware with:

```cpp
#define DEMO_MODE 1
```

Then, while the laptop has internet access:

```bash
cd ~/smart-home-platform
./demo/setup-demo.sh
```

## Start the demo

1. Plug in the ESP32.
2. Close Arduino Serial Monitor.
3. Run:

```bash
cd ~/smart-home-platform
./demo/start-demo.sh
```

Open:

```text
http://localhost:5173
```

`start-demo.sh` starts Docker, the USB bridge, and the React frontend. It also waits for valid ESP32 telemetry before reporting that the demo is ready.

## Stop the demo

```bash
cd ~/smart-home-platform
./demo/stop-demo.sh
```

This keeps the PostgreSQL data volume.

## Demo mode vs normal mode

**Demo mode**

```cpp
#define DEMO_MODE 1
```

ESP32 -> USB -> Ubuntu. Start with `./demo/start-demo.sh`.

**Normal mode**

```cpp
#define DEMO_MODE 0
```

ESP32 -> WiFi -> MQTT. Start the normal services with:

```bash
docker compose up -d
```

After changing `DEMO_MODE`, upload the firmware again.

## If the demo does not start

Check the bridge log:

```bash
tail -n 30 demo/bridge.log
```

Check Docker:

```bash
docker compose ps
curl -s http://localhost:3000/api/health
echo
```
