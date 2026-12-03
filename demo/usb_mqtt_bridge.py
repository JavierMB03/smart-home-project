import json
import os
import threading
import time

import paho.mqtt.client as mqtt
import serial

SERIAL_PORT = os.getenv("SERIAL_PORT", "/dev/ttyUSB0")
SERIAL_BAUD = int(os.getenv("SERIAL_BAUD", "115200"))
MQTT_HOST = os.getenv("MQTT_HOST", "hivemq")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))

TELEMETRY_TOPIC = "smarthome/room1/telemetry"
LIGHT_TOPIC = "smarthome/room1/light/set"
TELEMETRY_PREFIX = "DEMO_TELEMETRY:"

serial_lock = threading.Lock()
serial_connection = serial.Serial(
    SERIAL_PORT,
    SERIAL_BAUD,
    timeout=1,
)


def on_connect(client, userdata, flags, reason_code, properties):
    if reason_code == 0:
        print(f"Connected to MQTT broker at {MQTT_HOST}:{MQTT_PORT}")
        client.subscribe(LIGHT_TOPIC)
        print(f"Subscribed to {LIGHT_TOPIC}")
    else:
        print(f"MQTT connection failed with reason code {reason_code}")


def on_message(client, userdata, message):
    command = message.payload.decode("utf-8", errors="ignore").strip().upper()

    if message.topic != LIGHT_TOPIC or command not in {"ON", "OFF"}:
        return

    with serial_lock:
        serial_connection.write(f"{command}\n".encode("utf-8"))
        serial_connection.flush()

    print(f"Forwarded light command to ESP32: {command}")


client = mqtt.Client(
    callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
    client_id="smarthome-usb-demo-bridge",
)
client.on_connect = on_connect
client.on_message = on_message

print(f"Opening ESP32 serial connection on {SERIAL_PORT} at {SERIAL_BAUD} baud")
print("Close Arduino Serial Monitor while the demo bridge is running.")

while True:
    try:
        client.connect(MQTT_HOST, MQTT_PORT, keepalive=30)
        break
    except OSError as error:
        print(f"Waiting for MQTT broker: {error}")
        time.sleep(2)

client.loop_start()

try:
    while True:
        raw_line = serial_connection.readline()

        if not raw_line:
            continue

        line = raw_line.decode("utf-8", errors="ignore").strip()

        if not line:
            continue

        if not line.startswith(TELEMETRY_PREFIX):
            print(f"ESP32: {line}")
            continue

        payload = line[len(TELEMETRY_PREFIX):].strip()

        try:
            json.loads(payload)
        except json.JSONDecodeError as error:
            print(f"Ignored invalid telemetry JSON: {error}")
            continue

        result = client.publish(TELEMETRY_TOPIC, payload)

        if result.rc != mqtt.MQTT_ERR_SUCCESS:
            print(f"Telemetry publish failed with MQTT code {result.rc}")

except KeyboardInterrupt:
    print("Stopping USB demo bridge")
finally:
    client.loop_stop()
    client.disconnect()
    serial_connection.close()
