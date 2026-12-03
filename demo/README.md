# USB Demo Mode

This mode lets the advisor demo run entirely from the Ubuntu laptop without WiFi communication from the ESP32.

Data path:

ESP32 sensors -> USB serial -> serial bridge -> local HiveMQ -> Node backend -> PostgreSQL -> React

Light control path:

React -> Node backend -> local HiveMQ -> serial bridge -> USB serial -> ESP32 LED

## Before the demo

1. In `firmware/LuxNMotion/LuxNMotion.ino`, make sure `DEMO_MODE` is set to `1`.
2. Upload that firmware to the ESP32.
3. Plug the ESP32 into the Ubuntu laptop and close Arduino Serial Monitor.
4. Confirm the device exists:

   ```bash
   ls -l /dev/ttyUSB*
   ```

   The default expected device is `/dev/ttyUSB0`.

5. Make sure the project `.env` file exists for PostgreSQL.
6. Build the demo bridge before the actual advisor demo while internet access is available:

   ```bash
   docker compose --profile demo build
   ```

## Start the demo

From the project root:

```bash
docker compose --profile demo up -d
```

Check everything:

```bash
docker compose --profile demo ps
docker compose logs --tail=30 serial-bridge
docker compose logs --tail=30 backend
```

The bridge should report that it opened `/dev/ttyUSB0`, connected to MQTT, and subscribed to the light topic.

Check backend health:

```bash
curl http://localhost:3000/api/health
```

Expected result:

```json
{"status":"ok","database":"connected","mqtt":"connected"}
```

Start React in a second terminal:

```bash
cd frontend
npm run dev
```

Open `http://localhost:5173`.

Live sensor readings should update every two seconds. The ON and OFF buttons should travel through MQTT and the USB bridge and control the LED on GPIO26.

## If the ESP32 is not `/dev/ttyUSB0`

For example, if it appears as `/dev/ttyUSB1`:

```bash
ESP32_SERIAL_DEVICE=/dev/ttyUSB1 docker compose --profile demo up -d
```

The container still uses `/dev/ttyUSB0` internally; Compose maps the selected host device to it.

## Stop the demo

```bash
docker compose --profile demo down
```

Do not add `-v` because that would remove the PostgreSQL volume.

## Return to normal home mode

Change:

```cpp
#define DEMO_MODE 1
```

to:

```cpp
#define DEMO_MODE 0
```

and upload the firmware again. Normal mode uses WiFi and the configured MQTT broker address just like before.
