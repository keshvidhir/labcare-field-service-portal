import { Pool } from "pg";

const API_URL = process.env.API_URL || "http://localhost:4000/api";
const INTERVAL = Number(process.env.SIMULATOR_INTERVAL_MS || 15000);

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required by the simulator.");
}

const pool = new Pool({
  connectionString: DATABASE_URL
});

const deviceIds = Array.from(
  { length: 300 },
  (_, i) => `MLS-${String(i + 1).padStart(5, "0")}`
);

const sequences = new Map<string, number>();

async function initializeSequences() {
  console.log("Loading analyzer sequence numbers from PostgreSQL...");

  const result = await pool.query<{
    serial_number: string;
    last_seq: string | number;
  }>(
    `SELECT serial_number, last_seq
     FROM analyzers
     WHERE serial_number = ANY($1::text[])`,
    [deviceIds]
  );

  if (result.rows.length !== deviceIds.length) {
    throw new Error(
      `Expected ${deviceIds.length} analyzers in the database, found ${result.rows.length}.`
    );
  }

  for (const row of result.rows) {
    sequences.set(row.serial_number, Number(row.last_seq));
  }

  console.log(
    `Loaded sequence numbers for ${sequences.size} analyzers.`
  );
}

type TelemetryType = "heartbeat" | "status" | "error";

async function send(
  device_id: string,
  seq: number,
  type: TelemetryType,
  extra: Record<string, unknown> = {},
  deviceTime: Date = new Date()
) {
  const payload = {
    device_id,
    seq,
    type,
    device_time: deviceTime.toISOString(),
    ...extra
  };

  try {
    const response = await fetch(`${API_URL}/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      console.error(
        "Telemetry rejected:",
        device_id,
        seq,
        response.status,
        await response.text()
      );
    }
  } catch (error) {
    console.error("Simulator request failed:", String(error));
  }
}

async function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextSequence(deviceId: string): number {
  const next = (sequences.get(deviceId) ?? 0) + 1;
  sequences.set(deviceId, next);
  return next;
}

// Scenario 1: Duplicate telemetry
async function simulateDuplicate(deviceId: string) {
  const seq = nextSequence(deviceId);

  console.log("Testing duplicate telemetry:", deviceId);

  await send(deviceId, seq, "heartbeat");
  await send(deviceId, seq, "heartbeat");
}

// Scenario 2: Out-of-order telemetry
async function simulateOutOfOrder(deviceId: string) {
  const earlierSeq = nextSequence(deviceId);
  const laterSeq = nextSequence(deviceId);

  console.log("Testing out-of-order telemetry:", deviceId);

  // Send the later message before the earlier message.
  await send(deviceId, laterSeq, "heartbeat");
  await send(deviceId, earlierSeq, "heartbeat");
}

// Scenario 3: Two-hour offline buffered burst
async function simulateOfflineBurst(deviceId: string) {
  console.log("Testing two-hour offline buffered burst:", deviceId);

  const bufferedMessages: Array<{
    seq: number;
    deviceTime: Date;
  }> = [];

  // Generate eight messages covering a simulated two-hour outage.
  for (let i = 8; i >= 1; i--) {
    bufferedMessages.push({
      seq: nextSequence(deviceId),
      deviceTime: new Date(Date.now() - i * 15 * 60 * 1000)
    });
  }

  // Deliver the buffered messages rapidly after the simulated outage.
  for (const message of bufferedMessages) {
    await send(
      deviceId,
      message.seq,
      "heartbeat",
      {},
      message.deviceTime
    );
  }

  console.log(
    `Buffered burst delivered: ${bufferedMessages.length} messages`
  );
}

// Scenario 4: Device clock three hours ahead
async function simulateClockSkew(deviceId: string) {
  console.log("Testing device clock +3 hours:", deviceId);

  const deviceTime = new Date(Date.now() + 3 * 60 * 60 * 1000);

  await send(
    deviceId,
    nextSequence(deviceId),
    "heartbeat",
    {},
    deviceTime
  );
}

// Scenario 5: Analyzer repeatedly switches online/offline
async function simulateFlapping(deviceId: string) {
  console.log("Testing analyzer flapping:", deviceId);

  const statuses = ["Offline", "Online", "Offline", "Online"];

  for (const status of statuses) {
    await send(
      deviceId,
      nextSequence(deviceId),
      "status",
      { status }
    );

    await wait(1000);
  }
}

// Run the planted fault scenarios once at startup.
async function runFaultScenarios() {
  console.log("Starting LabCare fault scenario tests...");

  await simulateFlapping(deviceIds[0]);
  await simulateClockSkew(deviceIds[1]);
  await simulateOutOfOrder(deviceIds[2]);
  await simulateOfflineBurst(deviceIds[3]);
  await simulateDuplicate(deviceIds[4]);

  console.log("Initial fault scenario tests completed.");
}

// Normal telemetry from all 300 analyzers.
async function runNormalTelemetry() {
  while (true) {
    for (let i = 0; i < deviceIds.length; i++) {
      const deviceId = deviceIds[i];

      // The first five devices are reserved for fault scenarios.
      if (i >= 5) {
        const seq = nextSequence(deviceId);

        if (i % 45 === 0) {
          await send(deviceId, seq, "error", {
            code: "E-205",
            severity: "high"
          });

          // Deliberate duplicate for idempotency testing.
          await send(deviceId, seq, "error", {
            code: "E-205",
            severity: "high"
          });
        } else {
          await send(deviceId, seq, "heartbeat");
        }
      }

      if (i % 25 === 0) {
        await wait(100);
      }
    }

    await wait(INTERVAL);
  }
}

async function run() {
  console.log(
    `LabCare simulator starting for ${deviceIds.length} devices.`
  );

  await initializeSequences();

  console.log("Database sequence initialization completed.");

  await runFaultScenarios();

  await runNormalTelemetry();
}

run().catch((error) => {
  console.error("Simulator stopped:", error);
  process.exitCode = 1;
});