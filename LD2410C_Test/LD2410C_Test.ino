#include <ld2410.h>

ld2410 radar;

#define RADAR_SERIAL Serial1
#define RADAR_RX_PIN 32
#define RADAR_TX_PIN 33

unsigned long lastReading = 0;

void setup() {
  Serial.begin(115200);

  RADAR_SERIAL.begin(
    256000,
    SERIAL_8N1,
    RADAR_RX_PIN,
    RADAR_TX_PIN
  );

  delay(500);

  Serial.println("Starting LD2410C test...");

  if (radar.begin(RADAR_SERIAL)) {
    Serial.println("LD2410C connected!");
  } else {
    Serial.println("LD2410C NOT detected.");
  }
}

void loop() {
  radar.read();

  if (millis() - lastReading >= 1000) {
    lastReading = millis();

    if (radar.presenceDetected()) {
      Serial.println("PRESENCE DETECTED");

      if (radar.movingTargetDetected()) {
        Serial.print("Moving distance: ");
        Serial.print(radar.movingTargetDistance());
        Serial.print(" cm | Energy: ");
        Serial.println(radar.movingTargetEnergy());
      }

      if (radar.stationaryTargetDetected()) {
        Serial.print("Stationary distance: ");
        Serial.print(radar.stationaryTargetDistance());
        Serial.print(" cm | Energy: ");
        Serial.println(radar.stationaryTargetEnergy());
      }

    } else {
      Serial.println("NO PERSON DETECTED");
    }

    Serial.println("----------------------");
  }
}