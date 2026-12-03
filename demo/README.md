# Smart Home USB Demo

## Demo Mode

Demo mode lets the project run without WiFi on the ESP32.

Connection:

```text
Sensors → ESP32 → USB → Ubuntu Laptop → MQTT → Backend → PostgreSQL → React
```

### 1. Connect ESP32

Connect the ESP32 to the Ubuntu laptop with USB.

Make sure the firmware has:

```cpp
#define DEMO_MODE 1
```

Arduino Serial Monitor must be closed.

### 2. Start Docker

From the project folder:

```bash
cd ~/smart-home-platform
docker compose --profile demo up -d
```

Check that everything is running:

```bash
docker compose --profile demo ps
```

Optional health check:

```bash
curl http://localhost:3000/api/health
echo
```

Expected:

```json
{"status":"ok","database":"connected","mqtt":"connected"}
```

### 3. Start React

```bash
cd ~/smart-home-platform/frontend
npm run dev
```

Open:

```text
http://localhost:5173
```

The dashboard should show live sensor readings and allow the LED to be turned ON and OFF.

### Stop Demo

```bash
cd ~/smart-home-platform
docker compose --profile demo down
```

Press `Ctrl+C` in the terminal running React.

## Demo Mode vs Normal Mode

### Demo Mode

```cpp
#define DEMO_MODE 1
```

Uses:

```text
ESP32 → USB → Ubuntu laptop
```

No ESP32 WiFi connection is required.

Start Docker with:

```bash
docker compose --profile demo up -d
```

### Normal Mode

```cpp
#define DEMO_MODE 0
```

Uses:

```text
ESP32 → WiFi → MQTT server
```

Start Docker normally:

```bash
docker compose up -d
```

After changing `DEMO_MODE`, upload the firmware to the ESP32 again.
