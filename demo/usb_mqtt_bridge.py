import json
import os
import signal
import sys
import threading
import time

import paho.mqtt.client as mqtt
import serial
from serial import SerialException

SERIAL_PORT = os.getenv("SERIAL_PORT", "/dev/ttyUSB0")
SERIAL_BAUD = int(os.getenv("SERIAL_BAUD", "115200"))
MQTT_HOST = os.getenv("MQTT_HOST", "localhost")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))

TELEMETRY_TOPIC = "smarthome/room1/telemetry"
LIGHT_TOPIC = "smarthome/room1/light/set"
TELEMETRY_PREFIX = b"DEMO_TELEMETRY:"
MAX_RX_BUFFER = 4096
SERIAL_SILENCE_TIMEOUT = 12

stop_event = threading.Event()
serial_lock = threading.Lock()
serial_connection = None
telemetry_count = 0


def open_serial():
    """Open the ESP32 without asserting DTR/RTS reset/boot control lines."""
    while not stop_event.is_set():
        try:
            connection = serial.Serial()
            connection.port = SERIAL_PORT
            connection.baudrate = SERIAL_BAUD
            connection.bytesize = serial.EIGHTBITS
            connection.parity = serial.PARITY_NONE
            connection.stopbits = serial.STOPBITS_ONE
            connection.timeout = 0.25
            connection.write_timeout = 1
            connection.exclusive = True

            # Set these while the port is still closed. On many ESP32 dev boards
            # DTR/RTS are wired to EN/GPIO0 for automatic flashing. PySerial's
            # defaults can otherwise reset the board or leave it in a bad state.
            connection.dtr = False
            connection.rts = False
            connection.open()

            # Re-apply the desired inactive state after open as well.
            connection.dtr = False
            connection.rts = False
            time.sleep(0.25)
            connection.reset_input_buffer()

            print(
                f"Opened ESP32 serial connection on {SERIAL_PORT} "
                f"at {SERIAL_BAUD} baud",
                flush=True,
            )
            return connection
        except (SerialException, OSError, ValueError) as error:
            print(f"Waiting for ESP32 serial port: {error}", flush=True)
            time.sleep(2)

    return None


def on_connect(client, userdata, flags, reason_code, properties):
    if reason_code == 0:
        print(f"Connected to MQTT broker at {MQTT_HOST}:{MQTT_PORT}", flush=True)
        client.subscribe(LIGHT_TOPIC)
        print(f"Subscribed to {LIGHT_TOPIC}", flush=True)
    else:
        print(f"MQTT connection failed with reason code {reason_code}", flush=True)


def on_disconnect(client, userdata, disconnect_flags, reason_code, properties):
    if not stop_event.is_set():
        print(f"MQTT disconnected with reason code {reason_code}; reconnecting", flush=True)


def on_message(client, userdata, message):
    global serial_connection

    command = message.payload.decode("utf-8", errors="ignore").strip().upper()

    if message.topic != LIGHT_TOPIC or command not in {"ON", "OFF"}:
        return

    with serial_lock:
        if serial_connection is None or not serial_connection.is_open:
            print(
                f"Could not forward light command; serial port is unavailable: {command}",
                flush=True,
            )
            return

        try:
            serial_connection.write(f"{command}\n".encode("ascii"))
            serial_connection.flush()
            print(f"Forwarded light command to ESP32: {command}", flush=True)
        except (SerialException, OSError) as error:
            print(f"Failed to write light command to ESP32: {error}", flush=True)


def connect_mqtt(client):
    while not stop_event.is_set():
        try:
            client.connect(MQTT_HOST, MQTT_PORT, keepalive=30)
            return True
        except OSError as error:
            print(f"Waiting for MQTT broker: {error}", flush=True)
            time.sleep(2)

    return False


def close_serial():
    global serial_connection

    with serial_lock:
        if serial_connection is not None:
            try:
                serial_connection.close()
            except SerialException:
                pass
            serial_connection = None


def handle_signal(signum, frame):
    stop_event.set()


def extract_frames(rx_buffer, chunk):
    """Return complete demo payloads while tolerating garbage and split reads."""
    rx_buffer.extend(chunk)
    payloads = []

    while True:
        prefix_index = rx_buffer.find(TELEMETRY_PREFIX)

        if prefix_index < 0:
            # Keep only enough trailing bytes to catch a prefix split across reads.
            keep = max(0, len(TELEMETRY_PREFIX) - 1)
            if len(rx_buffer) > keep:
                del rx_buffer[:-keep]
            break

        if prefix_index > 0:
            del rx_buffer[:prefix_index]

        newline_index = rx_buffer.find(b"\n", len(TELEMETRY_PREFIX))
        if newline_index < 0:
            # A normal telemetry line is far smaller than this. If no newline
            # appears, discard one byte so the parser can search for a new prefix.
            if len(rx_buffer) > MAX_RX_BUFFER:
                del rx_buffer[0]
                continue
            break

        frame = bytes(rx_buffer[len(TELEMETRY_PREFIX):newline_index]).strip(b"\r ")
        del rx_buffer[: newline_index + 1]

        try:
            payload = frame.decode("utf-8")
            json.loads(payload)
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue

        payloads.append(payload)

    return payloads


def publish_payload(client, payload):
    global telemetry_count

    result = client.publish(TELEMETRY_TOPIC, payload)
    if result.rc != mqtt.MQTT_ERR_SUCCESS:
        print(f"Telemetry publish failed with MQTT code {result.rc}", flush=True)
        return False

    telemetry_count += 1
    if telemetry_count == 1:
        print("Telemetry forwarding started", flush=True)
    elif telemetry_count % 30 == 0:
        print(f"Telemetry healthy: {telemetry_count} readings forwarded", flush=True)

    return True


def main():
    global serial_connection

    signal.signal(signal.SIGINT, handle_signal)
    signal.signal(signal.SIGTERM, handle_signal)

    print("Smart Home USB demo bridge", flush=True)
    print("Arduino Serial Monitor must be closed while this bridge is running.", flush=True)

    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id="smarthome-usb-demo-bridge",
    )
    client.on_connect = on_connect
    client.on_disconnect = on_disconnect
    client.on_message = on_message
    client.reconnect_delay_set(min_delay=1, max_delay=5)

    if not connect_mqtt(client):
        return 1

    client.loop_start()
    serial_connection = open_serial()

    if serial_connection is None:
        client.loop_stop()
        client.disconnect()
        return 1

    rx_buffer = bytearray()
    last_serial_byte = time.monotonic()
    last_no_telemetry_notice = 0.0

    try:
        while not stop_event.is_set():
            connection = serial_connection
            if connection is None:
                connection = open_serial()
                serial_connection = connection
                rx_buffer.clear()
                last_serial_byte = time.monotonic()
                if connection is None:
                    break

            try:
                waiting = connection.in_waiting
                chunk = connection.read(min(max(waiting, 1), 1024))
            except (SerialException, OSError) as error:
                print(f"Serial connection lost: {error}", flush=True)
                close_serial()
                rx_buffer.clear()
                continue

            now = time.monotonic()

            if chunk:
                last_serial_byte = now
                for payload in extract_frames(rx_buffer, chunk):
                    publish_payload(client, payload)
                continue

            if now - last_serial_byte > SERIAL_SILENCE_TIMEOUT:
                print("No serial bytes for 12 seconds; reopening serial port", flush=True)
                close_serial()
                rx_buffer.clear()
                last_serial_byte = now
                continue

            # If bytes are arriving but no valid demo frame has ever appeared,
            # report it occasionally without repeatedly resetting the ESP32.
            if telemetry_count == 0 and now - last_no_telemetry_notice > 8:
                print(
                    "Serial bytes are arriving; waiting for a valid DEMO_TELEMETRY frame",
                    flush=True,
                )
                last_no_telemetry_notice = now

    finally:
        print("Stopping USB demo bridge", flush=True)
        stop_event.set()
        close_serial()
        client.loop_stop()
        try:
            client.disconnect()
        except Exception:
            pass

    return 0


if __name__ == "__main__":
    sys.exit(main())
