const mqtt = require("mqtt");
const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json());

const MQTT_SERVER =
  process.env.MQTT_SERVER || "mqtt://localhost:1883";

const MQTT_TOPIC = "smarthome/room1/telemetry";
const LIGHT_TOPIC = "smarthome/room1/light/set";
const LOG_SENSOR_READINGS =
  process.env.LOG_SENSOR_READINGS === "true";

const pool = new Pool({
  host: process.env.POSTGRES_HOST || "localhost",
  port: process.env.POSTGRES_PORT || 5432,
  database: process.env.POSTGRES_DB || "smarthome",
  user: process.env.POSTGRES_USER || "smarthome",
  password: process.env.POSTGRES_PASSWORD
});

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL pool error:", error);
});

let latestReading = null;


// ---------------------------------
// PostgreSQL setup
// ---------------------------------

async function initializeDatabase(maxAttempts = 10, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await pool.query("SELECT 1");
      console.log("PostgreSQL connected");

      await pool.query(`
        CREATE TABLE IF NOT EXISTS sensor_readings (
          id SERIAL PRIMARY KEY,
          lux REAL NOT NULL,
          motion BOOLEAN NOT NULL,
          presence BOOLEAN,
          occupied BOOLEAN,
          moving BOOLEAN,
          stationary BOOLEAN,
          distance INTEGER,
          moving_energy INTEGER,
          stationary_energy INTEGER,
          received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await pool.query(`
        ALTER TABLE sensor_readings
        ADD COLUMN IF NOT EXISTS presence BOOLEAN,
        ADD COLUMN IF NOT EXISTS occupied BOOLEAN,
        ADD COLUMN IF NOT EXISTS moving BOOLEAN,
        ADD COLUMN IF NOT EXISTS stationary BOOLEAN,
        ADD COLUMN IF NOT EXISTS distance INTEGER,
        ADD COLUMN IF NOT EXISTS moving_energy INTEGER,
        ADD COLUMN IF NOT EXISTS stationary_energy INTEGER
      `);

      console.log("sensor_readings table ready");

      await pool.query(`
        CREATE TABLE IF NOT EXISTS light_actions (
          id SERIAL PRIMARY KEY,
          state VARCHAR(3) NOT NULL,
          source VARCHAR(50) NOT NULL DEFAULT 'dashboard',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      console.log("light_actions table ready");
      return;

    } catch (error) {
      console.error(
        `Database setup attempt ${attempt}/${maxAttempts} failed:`,
        error.message
      );

      if (attempt === maxAttempts) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}


// ---------------------------------
// MQTT setup
// ---------------------------------

console.log("Starting Smart Home backend...");

const client = mqtt.connect(MQTT_SERVER);

client.on("connect", () => {
  console.log("Connected to HiveMQ");

  client.subscribe(MQTT_TOPIC, (error) => {
    if (error) {
      console.log("Subscription error:", error);
    } else {
      console.log(`Subscribed to ${MQTT_TOPIC}`);
    }
  });
});

client.on("reconnect", () => {
  console.log("Reconnecting to HiveMQ...");
});

client.on("offline", () => {
  console.log("HiveMQ connection is offline");
});

client.on("error", (error) => {
  console.error("MQTT error:", error.message);
});


client.on("message", async (topic, message) => {
  try {
    const data = JSON.parse(message.toString());

    // -----------------------------
    // Read sensor values
    // -----------------------------

    const lux = Number(data.lux);

    const motion = data.motion === true;
    const presence = data.presence === true;
    const occupied = data.occupied === true;
    const moving = data.moving === true;
    const stationary = data.stationary === true;

    const distance = Number(data.distance) || 0;
    const movingEnergy = Number(data.movingEnergy) || 0;
    const stationaryEnergy = Number(data.stationaryEnergy) || 0;


    // -----------------------------
    // Store latest reading in memory
    // -----------------------------

    latestReading = {
      lux: lux,
      motion: motion,
      presence: presence,
      occupied: occupied,
      moving: moving,
      stationary: stationary,
      distance: distance,
      movingEnergy: movingEnergy,
      stationaryEnergy: stationaryEnergy,
      receivedAt: new Date()
    };

    if (LOG_SENSOR_READINGS) {
      console.log("Sensor reading received:");
      console.log(latestReading);
    }


    // -----------------------------
    // Save reading to PostgreSQL
    // -----------------------------

    const result = await pool.query(
      `
      INSERT INTO sensor_readings (
        lux,
        motion,
        presence,
        occupied,
        moving,
        stationary,
        distance,
        moving_energy,
        stationary_energy
      )
      VALUES (
        $1,
        $2,
        $3,
        $4,
        $5,
        $6,
        $7,
        $8,
        $9
      )
      RETURNING *
      `,
      [
        lux,
        motion,
        presence,
        occupied,
        moving,
        stationary,
        distance,
        movingEnergy,
        stationaryEnergy
      ]
    );

    if (LOG_SENSOR_READINGS) {
      console.log("Saved to PostgreSQL:");
      console.log(result.rows[0]);
      console.log("-------------------------");
    }

  } catch (error) {
    console.error("Error processing sensor reading:", error);
  }
});


// ---------------------------------
// API
// ---------------------------------

app.get("/", (req, res) => {
  res.send("Smart Home Backend is running");
});

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");

    const mqttStatus = client.connected
      ? "connected"
      : "disconnected";

    const response = {
      status: client.connected ? "ok" : "degraded",
      database: "connected",
      mqtt: mqttStatus
    };

    res.status(client.connected ? 200 : 503).json(response);

  } catch (error) {
    res.status(503).json({
      status: "error",
      database: "disconnected",
      mqtt: client.connected ? "connected" : "disconnected"
    });
  }
});


app.get("/api/latest", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT *
      FROM sensor_readings
      ORDER BY received_at DESC
      LIMIT 1
    `);

    if (result.rows.length === 0) {
      return res.json({
        message: "No sensor readings stored yet"
      });
    }

    res.json(result.rows[0]);

  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Database error"
    });
  }
});


app.get("/api/readings", async (req, res) => {
  try {
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 1000)
      : 100;

    const result = await pool.query(
      `
      SELECT *
      FROM sensor_readings
      ORDER BY received_at DESC
      LIMIT $1
      `,
      [limit]
    );

    res.json(result.rows);

  } catch (error) {
    console.error(error);

    res.status(500).json({
      error: "Database error"
    });
  }
});

//---------------------
//Light recorded actions
//-------------------------

app.get("/api/light-actions", async (req, res) => {
  try {
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 10;

    const result = await pool.query(
      `
      SELECT *
      FROM light_actions
      ORDER BY created_at DESC
      LIMIT $1
      `,
      [limit]
    );

    res.json(result.rows);

  } catch (error) {
    console.error("Error getting light actions:", error);

    res.status(500).json({
      error: "Database error"
    });
  }
});

// ---------------------------------
// Light control
// ---------------------------------

app.post("/api/light", (req, res) => {
  const state = req.body.state;

  if (state !== "ON" && state !== "OFF") {
    return res.status(400).json({
      error: "State must be ON or OFF"
    });
  }

  if (!client.connected) {
    return res.status(503).json({
      error: "MQTT broker is not connected"
    });
  }

  client.publish(LIGHT_TOPIC, state, async (error) => {
    if (error) {
      console.error("Failed to publish light command:", error);

      return res.status(500).json({
        error: "Failed to send light command"
      });
    }

    try {
      const result = await pool.query(
        `
        INSERT INTO light_actions (state, source)
        VALUES ($1, $2)
        RETURNING *
        `,
        [state, "dashboard"]
      );

      console.log(`Light command sent: ${state}`);
      console.log("Light action saved:");
      console.log(result.rows[0]);

      res.json({
        success: true,
        state: state
      });

    } catch (dbError) {
      console.error("Failed to save light action:", dbError);

      res.status(500).json({
        error: "Light command sent, but action could not be saved"
      });
    }
  });
});

// ---------------------------------
// Start server
// ---------------------------------

async function startServer() {
  try {
    await initializeDatabase();

    app.listen(3000, () => {
      console.log("API running on port 3000");
    });

  } catch (error) {
    console.error("Backend could not initialize the database:", error);
    process.exit(1);
  }
}

startServer();
