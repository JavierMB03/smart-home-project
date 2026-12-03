import { useEffect, useState } from "react";
import "./App.css";

function BooleanValue({ value }) {
  return (
    <span className={`boolean ${value ? "boolean-true" : "boolean-false"}`}>
      {value ? "TRUE" : "FALSE"}
    </span>
  );
}

function App() {
  const [reading, setReading] = useState(null);
  const [readings, setReadings] = useState([]);
  const [lightActions, setLightActions] = useState([]);
  const [error, setError] = useState("");
  const [lightStatus, setLightStatus] = useState("UNKNOWN");

  async function getSensorData() {
    try {
      const latestResponse = await fetch(
        "http://localhost:3000/api/latest"
      );

      const readingsResponse = await fetch(
        "http://localhost:3000/api/readings?limit=10"
      );

      const lightActionsResponse = await fetch(
        "http://localhost:3000/api/light-actions?limit=10"
      );

      if (
        !latestResponse.ok ||
        !readingsResponse.ok ||
        !lightActionsResponse.ok
      ) {
        throw new Error("Could not get sensor data");
      }

      const latestData = await latestResponse.json();
      const historyData = await readingsResponse.json();
      const lightActionsData = await lightActionsResponse.json();

      if (latestData.message) {
        setReading(null);
      } else {
        setReading(latestData);
      }

      setReadings(historyData);
      setLightActions(lightActionsData);

      if (lightActionsData.length > 0) {
        setLightStatus(lightActionsData[0].state);
      }

      setError("");

    } catch (err) {
      setError("Could not connect to backend");
    }
  }

  async function controlLight(state) {
    try {
      const response = await fetch(
        "http://localhost:3000/api/light",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            state: state
          })
        }
      );

      if (!response.ok) {
        throw new Error("Could not control light");
      }

      const data = await response.json();

      setLightStatus(data.state);
      setError("");

      // Refresh so the new light action appears immediately
      getSensorData();

    } catch (err) {
      setError("Could not send light command");
    }
  }

  useEffect(() => {
    getSensorData();

    const interval = setInterval(() => {
      getSensorData();
    }, 2000);

    return () => clearInterval(interval);
  }, []);

  return (
    <div className="dashboard">

      <h1>Smart Home Dashboard</h1>
      <p className="subtitle">Room 1</p>

      {error && <p className="error">{error}</p>}

      {!reading && !error && (
        <p className="subtitle">Waiting for sensor data...</p>
      )}

      {reading && (
        <div className="cards">

          <div className="card">
            <h2>Ambient Light</h2>

            <div className="value">
              {reading.lux}
              <span> lux</span>
            </div>
          </div>

          <div className="card">
            <h2>Occupied</h2>
            <BooleanValue value={reading.occupied} />
          </div>

          <div className="card">
            <h2>Presence</h2>
            <BooleanValue value={reading.presence} />
          </div>

          <div className="card">
            <h2>Moving</h2>
            <BooleanValue value={reading.moving} />
          </div>

          <div className="card">
            <h2>Stationary</h2>
            <BooleanValue value={reading.stationary} />
          </div>

          <div className="card">
            <h2>Motion</h2>
            <BooleanValue value={reading.motion} />
          </div>

          <div className="card">
            <h2>Distance</h2>

            <div className="value">
              {reading.distance}
              <span> cm</span>
            </div>
          </div>

          <div className="card">
            <h2>Moving Energy</h2>

            <div className="value">
              {reading.moving_energy}
            </div>
          </div>

          <div className="card">
            <h2>Stationary Energy</h2>

            <div className="value">
              {reading.stationary_energy}
            </div>
          </div>

          <div className="card">
            <h2>Last Reading</h2>

            <div className="timestamp">
              {new Date(
                reading.received_at || reading.receivedAt
              ).toLocaleString()}
            </div>
          </div>

        </div>
      )}

      <div className="light-control">

        <h2>Light Control</h2>

        <p>
          Current command:{" "}
          <strong
            className={
              lightStatus === "ON"
                ? "light-on-text"
                : lightStatus === "OFF"
                ? "light-off-text"
                : ""
            }
          >
            {lightStatus}
          </strong>
        </p>

        <div className="light-buttons">

          <button
            className="on-button"
            onClick={() => controlLight("ON")}
          >
            Turn Light ON
          </button>

          <button
            className="off-button"
            onClick={() => controlLight("OFF")}
          >
            Turn Light OFF
          </button>

        </div>

      </div>

      <div className="history">

        <h2>Recent Light Actions</h2>

        <div className="table-container">
          <table>

            <thead>
              <tr>
                <th>Time</th>
                <th>State</th>
                <th>Source</th>
              </tr>
            </thead>

            <tbody>

              {lightActions.map((action) => (
                <tr key={action.id}>

                  <td>
                    {new Date(
                      action.created_at
                    ).toLocaleTimeString()}
                  </td>

                  <td>
                    <span
                      className={
                        action.state === "ON"
                          ? "boolean boolean-true"
                          : "boolean boolean-false"
                      }
                    >
                      {action.state}
                    </span>
                  </td>

                  <td>{action.source}</td>

                </tr>
              ))}

            </tbody>

          </table>
        </div>

      </div>

      <div className="history">

        <h2>Recent Sensor Readings</h2>

        <div className="table-container">
          <table>

            <thead>
              <tr>
                <th>Time</th>
                <th>Lux</th>
                <th>Occupied</th>
                <th>Presence</th>
                <th>Motion</th>
                <th>Moving</th>
                <th>Stationary</th>
                <th>Distance</th>
                <th>Moving Energy</th>
                <th>Stationary Energy</th>
              </tr>
            </thead>

            <tbody>

              {readings.map((item) => (
                <tr key={item.id}>

                  <td>
                    {new Date(
                      item.received_at
                    ).toLocaleTimeString()}
                  </td>

                  <td>{item.lux}</td>

                  <td>
                    {item.occupied === null
                      ? "-"
                      : <BooleanValue value={item.occupied} />}
                  </td>

                  <td>
                    {item.presence === null
                      ? "-"
                      : <BooleanValue value={item.presence} />}
                  </td>

                  <td>
                    <BooleanValue value={item.motion} />
                  </td>

                  <td>
                    {item.moving === null
                      ? "-"
                      : <BooleanValue value={item.moving} />}
                  </td>

                  <td>
                    {item.stationary === null
                      ? "-"
                      : <BooleanValue value={item.stationary} />}
                  </td>

                  <td>
                    {item.distance !== null
                      ? `${item.distance} cm`
                      : "-"}
                  </td>

                  <td>
                    {item.moving_energy ?? "-"}
                  </td>

                  <td>
                    {item.stationary_energy ?? "-"}
                  </td>

                </tr>
              ))}

            </tbody>

          </table>
        </div>

      </div>

    </div>
  );
}

export default App;
