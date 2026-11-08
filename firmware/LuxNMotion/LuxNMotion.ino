#include <WiFi.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <BH1750.h>
#include <ld2410.h>
#include "arduino_secrets.h"

// --------------------
// WiFi information
// --------------------
const char* WIFI_SSID = SECRET_WIFI_SSID;
const char* WIFI_PASSWORD = SECRET_WIFI_PASSWORD;

// --------------------
// MQTT information
// --------------------
const char* MQTT_SERVER = "192.168.1.133";
const int MQTT_PORT = 1883;

const char* MQTT_TOPIC = "smarthome/room1/telemetry";
const char* LIGHT_TOPIC = "smarthome/room1/light/set";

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

// Send MQTT data every 2 seconds
const unsigned long PUBLISH_INTERVAL = 2000;
unsigned long lastPublishTime = 0;

const unsigned long OCCUPANCY_TIMEOUT = 15000;
unsigned long lastPresenceTime = 0;

// --------------------
// WiFi + MQTT clients
// -----------------
WiFiClient espClient;
PubSubClient mqttClient(espClient);

// --------------------
// WiFi connection
// -----------------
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

// -----------------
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

  // Check if message is for the light
  if (String(topic) == LIGHT_TOPIC) {

    if (message == "ON") {
      digitalWrite(LIGHT_PIN, HIGH);
      Serial.println("LED turned ON");
    }

    if (message == "OFF") {
      digitalWrite(LIGHT_PIN, LOW);
      Serial.println("LED turned OFF");
    }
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

// --------------------
// Setup
// --------------------
void setup() {
  Serial.begin(115200);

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

  // --------------------
  // WiFi
  // --------------------
  connectToWiFi();

  // --------------------
  // MQTT
  // --------------------
  mqttClient.setServer(MQTT_SERVER, MQTT_PORT);
  mqttClient.setCallback(mqttCallback);
}

// ------------------
// Main loop
// --------------------
void loop() {

  // Keep MQTT connected
  if (!mqttClient.connected()) {
    connectToMQTT();
  }

  mqttClient.loop();

  // Read radar continuously instead of only every 2 seconds
  radar.read();

  // --------------------
  // Radar state
  // --------------------
  bool presence = radar.presenceDetected();
  bool moving = radar.movingTargetDetected();
  bool stationary = radar.stationaryTargetDetected();

  // If radar sees someone, remember the time
  if (presence) {
    lastPresenceTime = millis();
  }

  // Smoothed occupancy state
  bool occupied =
    presence ||
    (lastPresenceTime > 0 &&
     millis() - lastPresenceTime < OCCUPANCY_TIMEOUT);

  // --------------------
  // Publish every 2 sec
  // --------------------
  if (millis() - lastPublishTime >= PUBLISH_INTERVAL) {

    lastPublishTime = millis();

    // Read light level
    float lux = lightMeter.readLightLevel();

    // Default radar values
    int distance = 0;
    int movingEnergy = 0;
    int stationaryEnergy = 0;

    // Moving target data
    if (moving) {
      distance = radar.movingTargetDistance();
      movingEnergy = radar.movingTargetEnergy();
    }

    // Stationary target data
    if (stationary) {
      distance = radar.stationaryTargetDistance();
      stationaryEnergy = radar.stationaryTargetEnergy();
    }

    // --------------------
    // Create JSON
    // --------------------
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

    // --------------------
    // Print + publish
    // --------------------
    Serial.print("Publishing: ");
    Serial.println(message);

    mqttClient.publish(MQTT_TOPIC, message);
  }
}