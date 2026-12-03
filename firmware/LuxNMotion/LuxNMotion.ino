// Set to 1 for the USB-only advisor demo.
// Set to 0 for the normal WiFi + MQTT home setup.
#define DEMO_MODE 1

#if !DEMO_MODE
#include <WiFi.h>
#include <PubSubClient.h>
#include "arduino_secrets.h"
#endif

#include <Wire.h>
#include <BH1750.h>
#include <ld2410.h>

#if !DEMO_MODE
// --------------------
// WiFi information
// --------------------
const char* WIFI_SSID = SECRET_WIFI_SSID;
const char* WIFI_PASSWORD = SECRET_WIFI_PASSWORD;

// --------------------
// MQTT information
// --------------------
const char* MQTT_SERVER = "192.168.1.223";
const int MQTT_PORT = 1883;

const char* MQTT_TOPIC = "smarthome/room1/telemetry";
const char* LIGHT_TOPIC = "smarthome/room1/light/set";
#endif

// --------------------
// Sensors
// --------------------
BH1750 lightMeter;
ld2410 radar;

// LD2410C UART
#define RADAR_SERIAL Serial1
const int RADAR_RX_PIN = 32;
const int RADAR_TX_PIN = 33;

// --------------------
// Light
// --------------------
const int LIGHT_PIN = 26;

// --------------------
// Timing
// --------------------
const unsigned long PUBLISH_INTERVAL = 2000;
unsigned long lastPublishTime = 0;

const unsigned long OCCUPANCY_TIMEOUT = 15000;
unsigned long lastPresenceTime = 0;

// Serial command buffer used by USB demo mode.
String serialCommand = "";

#if !DEMO_MODE
// --------------------
// WiFi + MQTT clients
// --------------------
WiFiClient espClient;
PubSubClient mqttClient(espClient);
#endif

// --------------------
// Shared light command
// --------------------
void handleLightCommand(String message) {
  message.trim();
  message.toUpperCase();

  if (message == "ON") {
    digitalWrite(LIGHT_PIN, HIGH);
    Serial.println("LED turned ON");
  } else if (message == "OFF") {
    digitalWrite(LIGHT_PIN, LOW);
    Serial.println("LED turned OFF");
  }
}

#if DEMO_MODE
// --------------------
// USB serial commands
// --------------------
void handleSerialCommands() {
  while (Serial.available() > 0) {
    char incoming = (char)Serial.read();

    if (incoming == '\n' || incoming == '\r') {
      if (serialCommand.length() > 0) {
        handleLightCommand(serialCommand);
        serialCommand = "";
      }
    } else if (serialCommand.length() < 32) {
      serialCommand += incoming;
    }
  }
}
#else
// --------------------
// WiFi connection
// --------------------
void connectToWiFi() {
  Serial.print("Connecting to WiFi");

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("Connected to WiFi!");

  Serial.print("ESP32 IP address: ");
  Serial.println(WiFi.localIP());
}

// --------------------
// MQTT callback
// --------------------
void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String message = "";

  for (unsigned int i = 0; i < length; i++) {
    message += (char)payload[i];
  }

  Serial.print("Message received on ");
  Serial.print(topic);
  Serial.print(": ");
  Serial.println(message);

  if (String(topic) == LIGHT_TOPIC) {
    handleLightCommand(message);
  }
}

// --------------------
// MQTT connection
// --------------------
void connectToMQTT() {
  while (!mqttClient.connected()) {
    Serial.print("Connecting to HiveMQ...");

    if (mqttClient.connect("esp32-room1")) {
      Serial.println("connected!");

      mqttClient.subscribe(LIGHT_TOPIC);

      Serial.print("Subscribed to ");
      Serial.println(LIGHT_TOPIC);
    } else {
      Serial.print("failed, state=");
      Serial.println(mqttClient.state());
      delay(2000);
    }
  }
}
#endif

// --------------------
// Setup
// --------------------
void setup() {
  Serial.begin(115200);
  delay(500);

  // --------------------
  // BH1750
  // --------------------
  Wire.begin(21, 22);

  if (lightMeter.begin()) {
    Serial.println("BH1750 connected!");
  } else {
    Serial.println("BH1750 NOT detected.");
  }

  // --------------------
  // LD2410C
  // --------------------
  RADAR_SERIAL.begin(
    256000,
    SERIAL_8N1,
    RADAR_RX_PIN,
    RADAR_TX_PIN
  );

  delay(500);

  if (radar.begin(RADAR_SERIAL)) {
    Serial.println("LD2410C connected!");
  } else {
    Serial.println("LD2410C NOT detected.");
  }

  // --------------------
  // LED
  // --------------------
  pinMode(LIGHT_PIN, OUTPUT);
  digitalWrite(LIGHT_PIN, LOW);

#if DEMO_MODE
  Serial.println("DEMO MODE enabled: USB serial will carry telemetry and light commands.");
#else
  connectToWiFi();
  mqttClient.setServer(MQTT_SERVER, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
#endif
}

// --------------------
// Main loop
// --------------------
void loop() {
#if DEMO_MODE
  handleSerialCommands();
#else
  if (!mqttClient.connected()) {
    connectToMQTT();
  }

  mqttClient.loop();
#endif

  // Read radar continuously.
  radar.read();

  bool presence = radar.presenceDetected();
  bool moving = radar.movingTargetDetected();
  bool stationary = radar.stationaryTargetDetected();

  if (presence) {
    lastPresenceTime = millis();
  }

  bool occupied =
    presence ||
    (lastPresenceTime > 0 &&
     millis() - lastPresenceTime < OCCUPANCY_TIMEOUT);

  if (millis() - lastPublishTime >= PUBLISH_INTERVAL) {
    lastPublishTime = millis();

    float lux = lightMeter.readLightLevel();

    int distance = 0;
    int movingEnergy = 0;
    int stationaryEnergy = 0;

    if (moving) {
      distance = radar.movingTargetDistance();
      movingEnergy = radar.movingTargetEnergy();
    }

    if (stationary) {
      distance = radar.stationaryTargetDistance();
      stationaryEnergy = radar.stationaryTargetEnergy();
    }

    char message[300];

    snprintf(
      message,
      sizeof(message),
      "{"
      "\"lux\":%.2f,"
      "\"motion\":%s,"
      "\"presence\":%s,"
      "\"occupied\":%s,"
      "\"moving\":%s,"
      "\"stationary\":%s,"
      "\"distance\":%d,"
      "\"movingEnergy\":%d,"
      "\"stationaryEnergy\":%d"
      "}",
      lux,
      moving ? "true" : "false",
      presence ? "true" : "false",
      occupied ? "true" : "false",
      moving ? "true" : "false",
      stationary ? "true" : "false",
      distance,
      movingEnergy,
      stationaryEnergy
    );

#if DEMO_MODE
    // The USB bridge only forwards lines with this prefix.
    Serial.print("DEMO_TELEMETRY:");
    Serial.println(message);
#else
    Serial.print("Publishing: ");
    Serial.println(message);
    mqttClient.publish(MQTT_TOPIC, message);
#endif
  }
}
