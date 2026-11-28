import { createHash } from "crypto";
import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { z } from "zod";
import { createServer } from "http";
import { Server as SocketServer } from "socket.io";

const app = express();
const httpServer = createServer(app);
const io = new SocketServer(httpServer, { cors: { origin: process.env.CORS_ORIGIN || "http://localhost:5173" } });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET || "local-only-secret-change-me";

type AuthUser = { id: number; email: string; role: string; site_id: number | null; region: string | null };
type AuthRequest = Request & { user?: AuthUser };

app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(cors({ origin: process.env.CORS_ORIGIN || "http://localhost:5173" }));
app.use(express.json({ limit: "2mb" }));

function asyncHandler(fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: AuthRequest, res: Response, next: NextFunction) => Promise.resolve(fn(req, res, next)).catch(next);
}
function auth(req: AuthRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return res.status(401).json({ error: "Authentication required" });
  try {
    req.user = jwt.verify(header.slice(7), JWT_SECRET) as AuthUser;
    next();
  } catch { return res.status(401).json({ error: "Invalid or expired token" }); }
}
function allow(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) return res.status(403).json({ error: "You do not have permission to perform this action" });
    next();
  };
}
const customerRoles = ["CUSTOMER_USER", "CUSTOMER_MANAGER"];
const staffReadRoles = ["ENGINEER", "DISPATCHER", "SERVICE_MANAGER", "AUDITOR"];

app.get("/health", asyncHandler(async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ status: "ok", database: "connected", service: "labcare-api" });
}));
app.get("/api-docs", (_req, res) => res.json({
  title: "LabCare API",
  endpoints: [
    "POST /api/auth/login",
    "GET /api/me",
    "GET /api/analyzers",
    "GET /api/analyzers/:id",
    "GET /api/tickets",
    "POST /api/tickets",
    "PATCH /api/tickets/:id/status",
    "POST /api/telemetry"
  ]
}));

app.post("/api/auth/login", asyncHandler(async (req, res) => {
  const parsed = z.object({ email: z.string().email(), password: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Valid email and password are required" });
  const result = await pool.query("SELECT id,name,email,password_hash,role,site_id,region FROM users WHERE email=$1", [parsed.data.email.toLowerCase()]);
  const user = result.rows[0];
  if (!user || !(await bcrypt.compare(parsed.data.password, user.password_hash))) return res.status(401).json({ error: "Incorrect email or password" });
  const safeUser = { id: user.id, name: user.name, email: user.email, role: user.role, site_id: user.site_id, region: user.region };
  const token = jwt.sign(safeUser, JWT_SECRET, { expiresIn: "8h" });
  res.json({ token, user: safeUser });
}));
app.get("/api/me", auth, (req: AuthRequest, res) => res.json({ user: req.user }));

function scopeForUser(user: AuthUser, alias = "a", parameterIndex = 1) {
  if (customerRoles.includes(user.role)) {
    if (!user.site_id) {
      return { clause: "FALSE", params: [] as unknown[] };
    }

    return {
      clause: `${alias}.site_id = $${parameterIndex}`,
      params: [user.site_id]
    };
  }

  if (["ENGINEER", "DISPATCHER"].includes(user.role)) {
    if (!user.region?.trim()) {
      return { clause: "FALSE", params: [] as unknown[] };
    }

    return {
      clause: `EXISTS (
        SELECT 1
        FROM sites s
        WHERE s.id = ${alias}.site_id
          AND s.region = $${parameterIndex}
      )`,
      params: [user.region]
    };
  }

  // Service managers and auditors have organization-wide read access.
  return { clause: "TRUE", params: [] as unknown[] };
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }

  if (value !== null && typeof value === "object") {
    const sorted = Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce((result, key) => {
        result[key] = (value as Record<string, unknown>)[key];
        return result;
      }, {} as Record<string, unknown>);

    return `{${Object.keys(sorted)
      .map(key => `${JSON.stringify(key)}:${stableStringify(sorted[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

async function writeAuditLog(
  actorId: number | null,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details: Record<string, unknown> = {}
) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(8675309)");

    const previous = await client.query(
      "SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1"
    );

    const previousHash = previous.rows[0]?.entry_hash || null;
    const createdAt = new Date().toISOString();

    const entry = {
      actorId,
      action,
      entityType,
      entityId: entityId === null ? null : String(entityId),
      details,
      previousHash,
      createdAt
    };

    const entryHash = createHash("sha256")
      .update(stableStringify(entry))
      .digest("hex");

    await client.query(
      `INSERT INTO audit_logs
       (actor_id, action, entity_type, entity_id, details,
        previous_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        actorId,
        action,
        entityType,
        entityId === null ? null : String(entityId),
        JSON.stringify(details),
        previousHash,
        entryHash,
        createdAt
      ]
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

app.get("/api/dashboard", auth, asyncHandler(async (req: AuthRequest, res) => {
  const user = req.user!;
  const analyzerScope = scopeForUser(user);
  const ticketScope = scopeForUser(user, "t");

  const counts = await pool.query(
    `SELECT
       COUNT(*)::int AS analyzers,
       COUNT(*) FILTER (WHERE status='Offline')::int AS offline
     FROM analyzers a
     WHERE ${analyzerScope.clause}`,
    analyzerScope.params
  );

  let ticketWhere = ticketScope.clause;
  const ticketParams = [...ticketScope.params];

  if (user.role === "ENGINEER") {
    ticketParams.push(user.id);
    ticketWhere += `
      AND EXISTS (
        SELECT 1
        FROM engineers e
        WHERE e.id = t.assigned_engineer_id
          AND e.user_id = $${ticketParams.length}
      )`;
  }

  const tickets = await pool.query(
    `SELECT COUNT(*)::int AS tickets
     FROM tickets t
     WHERE ${ticketWhere}`,
    ticketParams
  );

  res.json({ ...counts.rows[0], ...tickets.rows[0] });
}));

app.get("/api/analyzers", auth, asyncHandler(async (req: AuthRequest, res) => {
  const scope = scopeForUser(req.user!);
  const values = [...scope.params];
  let where = scope.clause;
  const addFilter = (field: string, value: unknown) => {
    if (typeof value === "string" && value.trim()) { values.push(`%${value.trim()}%`); where += ` AND ${field} ILIKE $${values.length}`; }
  };
  addFilter("a.serial_number", req.query.search);
  addFilter("m.name", req.query.model);
  addFilter("s.region", req.query.region);
  if (typeof req.query.status === "string" && req.query.status) { values.push(req.query.status); where += ` AND a.status=$${values.length}`; }
  const result = await pool.query(
    `SELECT a.id,a.serial_number,a.firmware,a.install_date,a.contract_type,a.status,a.last_heartbeat,a.next_maintenance,
            m.name AS model,s.name AS site,s.region,s.timezone
     FROM analyzers a JOIN analyzer_models m ON m.id=a.model_id JOIN sites s ON s.id=a.site_id
     WHERE ${where} ORDER BY a.serial_number LIMIT 500`, values
  );
  res.json(result.rows);
}));

app.get("/api/analyzers/:id", auth, asyncHandler(async (req: AuthRequest, res) => {
  const scope = scopeForUser(req.user!, "a", 2);
  const result = await pool.query(
    `SELECT a.*,m.name AS model,m.maintenance_interval_days,m.typical_faults,m.parts_list,
            s.name AS site,s.region,s.address,s.timezone
     FROM analyzers a JOIN analyzer_models m ON m.id=a.model_id JOIN sites s ON s.id=a.site_id
     WHERE a.id=$1 AND (${scope.clause})`, [Number(req.params.id), ...scope.params]
  );
  if (!result.rowCount) return res.status(404).json({ error: "Analyzer not found" });
  const history = await pool.query("SELECT id,summary,serviced_at FROM service_history WHERE analyzer_id=$1 ORDER BY serviced_at DESC LIMIT 50", [req.params.id]);
  const telemetry = await pool.query(
    `SELECT seq
     FROM telemetry_messages
     WHERE device_id = $1
     ORDER BY seq DESC
     LIMIT 1`,
    [result.rows[0].serial_number]
  );

  const gaps = await pool.query(
    `WITH ordered AS (
       SELECT
         seq,
         LAG(seq) OVER (ORDER BY seq) AS previous_seq
       FROM telemetry_messages
       WHERE device_id = $1
     )
     SELECT
       previous_seq + 1 AS missing_from,
       seq - 1 AS missing_to,
       seq - previous_seq - 1 AS missing_count
     FROM ordered
     WHERE previous_seq IS NOT NULL
       AND seq > previous_seq + 1
     ORDER BY missing_from`,
    [result.rows[0].serial_number]
  );

  const missingSequenceCount = gaps.rows.reduce(
    (total, gap) => total + Number(gap.missing_count),
    0
  );

  const latestSequence = Number(telemetry.rows[0]?.seq || 0);

  res.json({
    ...result.rows[0],
    history: history.rows,
    latestSequence,
    sequenceGapDetected: (gaps.rowCount ?? 0) > 0,
    sequenceGaps: gaps.rows,
    missingSequenceCount
  });
}));

app.get("/api/tickets", auth, asyncHandler(async (req: AuthRequest, res) => {
  const user = req.user!;
  const scope = scopeForUser(user, "t");
  const values = [...scope.params];
  let where = scope.clause;

  if (user.role === "ENGINEER") {
    values.push(user.id);
    where += `
      AND EXISTS (
        SELECT 1
        FROM engineers assigned
        WHERE assigned.id = t.assigned_engineer_id
          AND assigned.user_id = $${values.length}
      )`;
  }

  const result = await pool.query(
    `SELECT t.*,a.serial_number,s.name AS site,u.name AS assigned_engineer
     FROM tickets t
     JOIN analyzers a ON a.id=t.analyzer_id
     JOIN sites s ON s.id=t.site_id
     LEFT JOIN engineers e ON e.id=t.assigned_engineer_id
     LEFT JOIN users u ON u.id=e.user_id
     WHERE ${where}
     ORDER BY t.created_at DESC
     LIMIT 300`,
    values
  );

  res.json(result.rows);
}));

app.post("/api/tickets", auth, allow(...customerRoles, "SERVICE_MANAGER", "DISPATCHER"), asyncHandler(async (req: AuthRequest, res) => {
  const parsed = z.object({
    analyzerId: z.number().int().positive(),
    title: z.string().min(3).max(150),
    description: z.string().min(5).max(3000),
    priority: z.enum(["Low", "Medium", "High", "Critical"]).default("Medium")
  }).safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid ticket details", details: parsed.error.flatten() });
  }

  const a = await pool.query(
    `SELECT a.id, a.site_id, a.serial_number, s.region
     FROM analyzers a
     JOIN sites s ON s.id = a.site_id
     WHERE a.id = $1`,
    [parsed.data.analyzerId]
  );

  if (!a.rowCount) {
    return res.status(404).json({ error: "Analyzer not found" });
  }

  const analyzer = a.rows[0];
  const user = req.user!;

  if (
    customerRoles.includes(user.role) &&
    analyzer.site_id !== user.site_id
  ) {
    return res.status(403).json({ error: "You cannot raise a ticket for another customer site" });
  }

  if (
    user.role === "DISPATCHER" &&
    analyzer.region !== user.region
  ) {
    return res.status(403).json({ error: "You cannot raise a ticket outside your region" });
  }

  const ticketNo = `LC-${Date.now().toString().slice(-8)}`;

  const created = await pool.query(
    `INSERT INTO tickets(ticket_number, analyzer_id, site_id, created_by, title, description, priority, status, source)
     VALUES($1, $2, $3, $4, $5, $6, $7, 'New', 'Customer')
     RETURNING *`,
    [
      ticketNo,
      analyzer.id,
      analyzer.site_id,
      user.id,
      parsed.data.title,
      parsed.data.description,
      parsed.data.priority
    ]
  );
  await writeAuditLog(
    user.id,
    "TICKET_CREATED",
    "ticket",
    created.rows[0].id,
    {
      ticketNumber: created.rows[0].ticket_number,
      analyzerId: created.rows[0].analyzer_id
    }
  );

  io.emit("ticket:created", created.rows[0]);
  res.status(201).json(created.rows[0]);
}));

const transitions: Record<string, string[]> = {
  New: ["Assigned"],
  Assigned: ["Travelling", "New"],
  Travelling: ["On site"],
  "On site": ["Waiting for parts", "Resolved"],
  "Waiting for parts": ["On site", "Resolved"],
  Resolved: ["Closed"],
  Closed: []
};

app.get("/api/dispatch/engineers",
  auth,
  allow("DISPATCHER", "SERVICE_MANAGER"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await pool.query(
      `SELECT id, name, region, certified_models
       FROM engineers
       WHERE ($1 = 'SERVICE_MANAGER' OR region = $2)
       ORDER BY region, name`,
      [req.user!.role, req.user!.region]
    );

    res.json(result.rows);
  })
);

app.get("/api/dispatch/bookings",
  auth,
  allow("DISPATCHER", "SERVICE_MANAGER", "ENGINEER"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const result = await pool.query(
      `SELECT
         b.id,
         b.ticket_id,
         t.ticket_number,
         t.title AS ticket_title,
         t.priority,
         b.engineer_id,
         e.name AS engineer_name,
         b.scheduled_start,
         b.scheduled_end,
         b.status,
         s.name AS site_name,
         s.region
       FROM dispatch_bookings b
       JOIN tickets t ON t.id = b.ticket_id
       JOIN engineers e ON e.id = b.engineer_id
       JOIN sites s ON s.id = t.site_id
       WHERE (
         $1 = 'SERVICE_MANAGER'
         OR ($1 = 'DISPATCHER' AND s.region = $2)
         OR (
         $1 = 'ENGINEER'
         AND e.user_id = $3
         AND e.region = $2
         )
       )
       ORDER BY b.scheduled_start ASC`,
      [req.user!.role, req.user!.region, req.user!.id]
    );

    res.json(result.rows);
  })
);

app.post("/api/dispatch/bookings",
  auth,
  allow("DISPATCHER", "SERVICE_MANAGER"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const parsed = z.object({
      ticketId: z.string().uuid(),
      engineerId: z.number().int().positive(),
      scheduledStart: z.string().datetime({ offset: true }),
      scheduledEnd: z.string().datetime({ offset: true })
    }).safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid booking details" });
    }

    const start = new Date(parsed.data.scheduledStart);
    const end = new Date(parsed.data.scheduledEnd);

    if (end <= start) {
      return res.status(400).json({
        error: "Booking end time must be after start time"
      });
    }

    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const ticketResult = await client.query(
        `SELECT
           t.id,
           t.status,
           t.site_id,
           s.region,
           a.model_id,
           m.name AS model
         FROM tickets t
         JOIN sites s ON s.id = t.site_id
         JOIN analyzers a ON a.id = t.analyzer_id
         JOIN analyzer_models m ON m.id = a.model_id
         WHERE t.id = $1
         FOR UPDATE OF t`,
        [parsed.data.ticketId]
      );

      if (!ticketResult.rowCount) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Ticket not found" });
      }

      const ticket = ticketResult.rows[0];

      // Dispatchers can only schedule tickets within their own region.
      if (
        req.user!.role === "DISPATCHER" &&
        ticket.region !== req.user!.region
      ) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          error: "You cannot schedule tickets outside your region"
        });
      }

      if (["Resolved", "Closed"].includes(ticket.status)) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "Cannot schedule a resolved or closed ticket"
        });
      }

      const engineerResult = await client.query(
        `SELECT id, name, region, certified_models
         FROM engineers
         WHERE id = $1`,
        [parsed.data.engineerId]
      );

      if (!engineerResult.rowCount) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Engineer not found" });
      }

      const engineer = engineerResult.rows[0];

      if (engineer.region !== ticket.region) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          error: "Engineer is not assigned to the ticket's region"
        });
      }

      if (!engineer.certified_models.includes(ticket.model)) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "Engineer is not certified for this analyzer model"
        });
      }

      const existingBooking = await client.query(
        `SELECT id
         FROM dispatch_bookings
         WHERE ticket_id = $1
           AND status IN ('Scheduled', 'In Progress')`,
        [ticket.id]
      );

      if (existingBooking.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          error: "This ticket already has an active booking"
        });
      }

      const bookingResult = await client.query(
        `INSERT INTO dispatch_bookings
           (ticket_id, engineer_id, scheduled_start, scheduled_end, created_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          ticket.id,
          engineer.id,
          start.toISOString(),
          end.toISOString(),
          req.user!.id
        ]
      );

      await client.query(
        `UPDATE tickets
         SET assigned_engineer_id = $1,
             status = CASE WHEN status = 'New' THEN 'Assigned' ELSE status END,
             version = version + 1,
             updated_at = NOW()
         WHERE id = $2`,
        [engineer.id, ticket.id]
      );

      await client.query("COMMIT");

      io.emit("dispatch:booking-created", bookingResult.rows[0]);

      return res.status(201).json({
        message: "Dispatch booking created successfully",
        booking: bookingResult.rows[0]
      });
    } catch (error: any) {
      await client.query("ROLLBACK");

      if (error.code === "23P01") {
        return res.status(409).json({
          error: "Engineer already has an overlapping booking"
        });
      }

      if (error.code === "23505") {
        return res.status(409).json({
          error: "An active booking already exists for this ticket"
        });
      }

      throw error;
    } finally {
      client.release();
    }
  })
);

app.patch("/api/tickets/:id/status", auth, allow("ENGINEER","DISPATCHER","SERVICE_MANAGER"), asyncHandler(async (req: AuthRequest, res) => {
  const parsed = z.object({
    status: z.enum(["New","Assigned","Travelling","On site","Waiting for parts","Resolved","Closed"]),
    expectedVersion: z.number().int().positive()
  }).safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid status or expectedVersion. A positive integer expectedVersion is required."
    });
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query(
      "SELECT t.*,s.region FROM tickets t JOIN sites s ON s.id=t.site_id WHERE t.id=$1 FOR UPDATE",
      [req.params.id]
    );

    if (!existing.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Ticket not found" });
    }

    const ticket = existing.rows[0];

    if (
      ["ENGINEER", "DISPATCHER"].includes(req.user!.role) &&
      ticket.region !== req.user!.region
    ) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: "Ticket is outside your region" });
    }

    // Engineers can only update tickets assigned to an engineer account linked to their own user and region.
    if (req.user!.role === "ENGINEER") {
      const assignment = await client.query(
        `SELECT 1
        FROM engineers
        WHERE id = $1
          AND user_id = $2
          AND region = $3`,
        [ticket.assigned_engineer_id, req.user!.id, req.user!.region]
      );

      if (!assignment.rowCount) {
        await client.query("ROLLBACK");
        return res.status(403).json({
          error: "This ticket is not assigned to you"
        });
      }
    }

    // Reject updates based on an outdated ticket version.
    if (ticket.version !== parsed.data.expectedVersion) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Ticket has been modified by another user. Refresh and try again.",
        currentVersion: ticket.version,
        currentStatus: ticket.status
      });
    }

    if (!transitions[ticket.status]?.includes(parsed.data.status)) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: `Transition from ${ticket.status} to ${parsed.data.status} is not allowed`,
        currentVersion: ticket.version,
        currentStatus: ticket.status
      });
    }

    const updated = await client.query(
      "UPDATE tickets SET status=$1,version=version+1,updated_at=NOW() WHERE id=$2 AND version=$3 RETURNING *",
      [parsed.data.status, req.params.id, parsed.data.expectedVersion]
    );

    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "Ticket was modified by another user. Refresh and try again."
      });
    }

    await client.query(
      "INSERT INTO service_history(analyzer_id,ticket_id,summary) VALUES($1,$2,$3)",
      [
        ticket.analyzer_id,
        ticket.id,
        `Ticket ${ticket.ticket_number} status changed to ${parsed.data.status}`
      ]
    );

    await client.query("COMMIT");

    await writeAuditLog(
      req.user!.id,
      "TICKET_STATUS_UPDATED",
      "ticket",
      req.params.id,
      {
        previousStatus: ticket.status,
        newStatus: parsed.data.status,
        previousVersion: ticket.version,
        newVersion: updated.rows[0].version
      }
    );

    io.emit("ticket:updated", updated.rows[0]);
    res.json(updated.rows[0]);

  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}));

const offlineSyncEventSchema = z.discriminatedUnion("type", [
  z.object({
    eventId: z.string().uuid(),
    ticketId: z.string().uuid(),
    type: z.literal("STATUS_UPDATE"),
    baseVersion: z.number().int().positive(),
    clientSequence: z.number().int().positive(),
    payload: z.object({
      status: z.enum([
        "New",
        "Assigned",
        "Travelling",
        "On site",
        "Waiting for parts",
        "Resolved",
        "Closed"
      ])
    })
  }),
  z.object({
    eventId: z.string().uuid(),
    ticketId: z.string().uuid(),
    type: z.literal("COMMENT"),
    baseVersion: z.number().int().positive(),
    clientSequence: z.number().int().positive(),
    payload: z.object({
      comment: z.string().trim().min(1).max(2000)
    })
  })
]);

app.post(
  "/api/engineer/sync",
  auth,
  allow("ENGINEER"),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const parsed = z.object({
      events: z.array(offlineSyncEventSchema).min(1).max(50)
    }).safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid offline sync events",
        details: parsed.error.flatten()
      });
    }

    const user = req.user!;
    const orderedEvents = [...parsed.data.events].sort(
      (a, b) => a.clientSequence - b.clientSequence
    );

    const results: Record<string, unknown>[] = [];

    for (const event of orderedEvents) {
      const client = await pool.connect();

      let eventResult: "ACCEPTED" | "CONFLICT" | "REJECTED";
      let responseData: Record<string, unknown>;
      let auditAction: string | null = null;
      let auditDetails: Record<string, unknown> = {};
      let updatedTicket: Record<string, any> | null = null;

      try {
        await client.query("BEGIN");

        // Claim the event. The unique constraint makes retries idempotent.
        const inserted = await client.query(
          `INSERT INTO offline_sync_events
           (user_id, event_id, ticket_id, event_type,
            base_version, client_sequence, payload)
           VALUES ($1,$2,$3,$4,$5,$6,$7)
           ON CONFLICT (user_id, event_id) DO NOTHING
           RETURNING id`,
          [
            user.id,
            event.eventId,
            event.ticketId,
            event.type,
            event.baseVersion,
            event.clientSequence,
            JSON.stringify(event.payload)
          ]
        );

        if (!inserted.rowCount) {
          const previous = await client.query(
            `SELECT result, response
             FROM offline_sync_events
             WHERE user_id = $1 AND event_id = $2`,
            [user.id, event.eventId]
          );

          await client.query("COMMIT");

          results.push({
            ...previous.rows[0].response,
            duplicate: true
          });

          continue;
        }

        const ticketResult = await client.query(
          `SELECT t.*, s.region
           FROM tickets t
           JOIN sites s ON s.id = t.site_id
           WHERE t.id = $1
           FOR UPDATE OF t`,
          [event.ticketId]
        );

        if (!ticketResult.rowCount) {
          eventResult = "REJECTED";
          responseData = { error: "Ticket not found" };
        } else {
          const ticket = ticketResult.rows[0];

          const assignment = await client.query(
            `SELECT 1
             FROM engineers
             WHERE id = $1
               AND user_id = $2
               AND region = $3`,
            [
              ticket.assigned_engineer_id,
              user.id,
              user.region
            ]
          );

          if (
            ticket.region !== user.region ||
            !assignment.rowCount
          ) {
            eventResult = "REJECTED";
            responseData = {
              error: "This ticket is not assigned to you or is outside your region"
            };
          } else if (ticket.version !== event.baseVersion) {
            eventResult = "CONFLICT";
            responseData = {
              error: "Ticket was modified after this offline action was created",
              currentVersion: ticket.version,
              currentStatus: ticket.status,
              ticket
            };
          } else if (event.type === "STATUS_UPDATE") {
            const newStatus = event.payload.status;

            if (!transitions[ticket.status]?.includes(newStatus)) {
              eventResult = "CONFLICT";
              responseData = {
                error: `Transition from ${ticket.status} to ${newStatus} is not allowed`,
                currentVersion: ticket.version,
                currentStatus: ticket.status,
                ticket
              };
            } else {
              const updated = await client.query(
                `UPDATE tickets
                 SET status = $1,
                     version = version + 1,
                     updated_at = NOW()
                 WHERE id = $2 AND version = $3
                 RETURNING *`,
                [newStatus, ticket.id, event.baseVersion]
              );

              if (!updated.rowCount) {
                eventResult = "CONFLICT";
                responseData = {
                  error: "Ticket was modified by another user",
                  currentVersion: ticket.version,
                  currentStatus: ticket.status
                };
              } else {
                updatedTicket = updated.rows[0];

                await client.query(
                  `INSERT INTO service_history
                   (analyzer_id, ticket_id, summary)
                   VALUES ($1,$2,$3)`,
                  [
                    ticket.analyzer_id,
                    ticket.id,
                    `Ticket ${ticket.ticket_number} status changed to ${newStatus} through offline sync`
                  ]
                );

                eventResult = "ACCEPTED";
                responseData = { ticket: updatedTicket };

                auditAction = "TICKET_STATUS_UPDATED_OFFLINE";
                auditDetails = {
                  eventId: event.eventId,
                  previousStatus: ticket.status,
                  newStatus,
                  previousVersion: ticket.version,
                  newVersion: updated.rows[0].version,
                  clientSequence: event.clientSequence
                };
              }
            }
          } else {
            const comment = await client.query(
              `INSERT INTO ticket_comments
               (ticket_id, user_id, comment)
               VALUES ($1,$2,$3)
               RETURNING *`,
              [
                ticket.id,
                user.id,
                event.payload.comment
              ]
            );

            eventResult = "ACCEPTED";
            responseData = { comment: comment.rows[0] };

            auditAction = "TICKET_COMMENT_ADDED_OFFLINE";
            auditDetails = {
              eventId: event.eventId,
              ticketNumber: ticket.ticket_number,
              clientSequence: event.clientSequence
            };
          }
        }

        const storedResponse = {
          eventId: event.eventId,
          status: eventResult,
          duplicate: false,
          ...responseData
        };

        await client.query(
          `UPDATE offline_sync_events
           SET result = $1,
               response = $2,
               processed_at = NOW()
           WHERE user_id = $3 AND event_id = $4`,
          [
            eventResult,
            JSON.stringify(storedResponse),
            user.id,
            event.eventId
          ]
        );

        await client.query("COMMIT");

      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }

      // Keep audit logging consistent with the existing online route.
      if (eventResult === "ACCEPTED" && auditAction) {
        await writeAuditLog(
          user.id,
          auditAction,
          "ticket",
          event.ticketId,
          auditDetails
        );
      }

      if (updatedTicket) {
        io.emit("ticket:updated", updatedTicket);
      }

      results.push({
        eventId: event.eventId,
        status: eventResult,
        duplicate: false,
        ...responseData
      });
    }

    res.json({ results });
  })
);

app.post("/api/tickets/:id/comments", auth, asyncHandler(async (req: AuthRequest, res) => {
  const user = req.user!;

  // Auditors have read-only access.
  if (user.role === "AUDITOR") {
    return res.status(403).json({ error: "Auditors have read-only access" });
  }

  const allowedRoles = [
    "CUSTOMER_USER",
    "CUSTOMER_MANAGER",
    "ENGINEER",
    "DISPATCHER",
    "SERVICE_MANAGER"
  ];

  if (!allowedRoles.includes(user.role)) {
    return res.status(403).json({ error: "You cannot comment on tickets" });
  }

  const parsed = z.object({
    comment: z.string().trim().min(1).max(2000)
  }).safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Comment is required" });
  }

  const check = await pool.query(
    `SELECT t.site_id, t.assigned_engineer_id, s.region
    FROM tickets t
    JOIN sites s ON s.id = t.site_id
    WHERE t.id = $1`,
    [req.params.id]
  );

  if (!check.rowCount) {
    return res.status(404).json({ error: "Ticket not found" });
  }

  const ticket = check.rows[0];

  if (
    customerRoles.includes(user.role) &&
    ticket.site_id !== user.site_id
  ) {
    return res.status(403).json({ error: "Forbidden" });
  }

  if (
    ["ENGINEER", "DISPATCHER"].includes(user.role) &&
    ticket.region !== user.region
  ) {
    return res.status(403).json({ error: "Ticket is outside your region" });
  }

  if (user.role === "ENGINEER") {
    const assignment = await pool.query(
      `SELECT 1
      FROM engineers
      WHERE id = $1
        AND user_id = $2
        AND region = $3`,
      [ticket.assigned_engineer_id, user.id, user.region]
    );

    if (!assignment.rowCount) {
      return res.status(403).json({
        error: "This ticket is not assigned to you"
      });
    }
  }

  const result = await pool.query(
    `INSERT INTO ticket_comments(ticket_id, user_id, comment)
     VALUES($1, $2, $3)
     RETURNING *`,
    [req.params.id, user.id, parsed.data.comment]
  );

  res.status(201).json(result.rows[0]);
}));

app.post("/api/telemetry", asyncHandler(async (req, res) => {
  const parsed = z.object({
    device_id: z.string().min(3),
    seq: z.number().int().positive(),
    type: z.enum(["heartbeat", "status", "error"]),
    status: z.enum(["Online", "Offline"]).optional(),
    code: z.string().optional(),
    severity: z.enum(["low", "medium", "high", "critical"]).optional(),
    device_time: z.string().datetime({ offset: true }).optional()
  }).safeParse(req.body);

  if (!parsed.success) {
    await pool.query(
      "INSERT INTO dead_letters(payload,reason) VALUES($1,$2)",
      [JSON.stringify(req.body), parsed.error.message]
    );
    return res.status(400).json({
      error: "Invalid telemetry stored in dead-letter store"
    });
  }

  const d = parsed.data;
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const analyzer = await client.query(
      `SELECT id, site_id, last_seq
       FROM analyzers
       WHERE serial_number = $1
       FOR UPDATE`,
      [d.device_id]
    );

    if (!analyzer.rowCount) {
      await client.query(
        "INSERT INTO dead_letters(payload,reason) VALUES($1,$2)",
        [JSON.stringify(req.body), "Unknown device_id"]
      );
      await client.query("COMMIT");

      return res.status(404).json({
        error: "Unknown device stored in dead-letter store"
      });
    }

    const device = analyzer.rows[0];
    const lastSeq = Number(device.last_seq);

    // Store each device sequence only once.
    // The database unique constraint also protects against duplicate messages.
    const inserted = await client.query(
      `INSERT INTO telemetry_messages
      (device_id,seq,message_type,code,severity,device_time,payload)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT (device_id,seq) DO NOTHING
      RETURNING id`,
      [
        d.device_id,
        d.seq,
        d.type,
        d.code || null,
        d.severity || null,
        d.device_time || null,
        JSON.stringify(req.body)
      ]
    );

    // If this sequence already exists, acknowledge it without processing it again.
    if (!inserted.rowCount) {
      await client.query("COMMIT");
      return res.json({ accepted: true, duplicate: true });
    }

    // Store late or out-of-order messages, but do not let them overwrite
    // the analyzer's current status or latest sequence.
    if (d.seq > lastSeq) {
      await client.query(
        `UPDATE analyzers
        SET last_heartbeat = CASE
              WHEN $1 = 'heartbeat' THEN NOW()
              ELSE last_heartbeat
            END,
            status = CASE
              WHEN $1 = 'status' THEN COALESCE($2,status)
              WHEN $1 = 'heartbeat' THEN 'Online'
              ELSE status
            END,
            last_seq = $3
        WHERE id = $4`,
        [d.type, d.status || null, d.seq, device.id]
      );
    }

    let createdTicket = null;

    if (
      d.type === "error" &&
      ["high", "critical"].includes(d.severity || "")
    ) {
      const open = await client.query(
        `SELECT id FROM tickets
         WHERE analyzer_id = $1
           AND status NOT IN ('Resolved','Closed')
           AND source = 'Telemetry'
         LIMIT 1`,
        [device.id]
      );

      if (!open.rowCount) {
        const ticketNumber = `AUTO-${d.device_id}-${d.seq}`;

        const ticket = await client.query(
          `INSERT INTO tickets
           (ticket_number,analyzer_id,site_id,title,description,priority,status,source)
           VALUES($1,$2,$3,$4,$5,$6,'New','Telemetry')
           RETURNING *`,
          [
            ticketNumber,
            device.id,
            device.site_id,
            `Automatic alert: ${d.code || "device error"}`,
            `High severity telemetry error received from ${d.device_id}.`,
            d.severity === "critical" ? "Critical" : "High"
          ]
        );

        createdTicket = ticket.rows[0];
      }
    }

    await client.query("COMMIT");

    if (createdTicket) {
      io.emit("ticket:created", createdTicket);
    }

    io.emit("telemetry:received", {
      device_id: d.device_id,
      seq: d.seq,
      type: d.type
    });

    return res.status(201).json({
      accepted: true,
      duplicate: false
    });

  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.get("/api/audit", auth, allow("AUDITOR","SERVICE_MANAGER"), asyncHandler(async (_req, res) => {
  const result = await pool.query(
    `SELECT id, actor_id, action, entity_type, entity_id,
            details, previous_hash, entry_hash, created_at
     FROM audit_logs
     ORDER BY id ASC`
  );

  let previousHash: string | null = null;
  let valid = true;

  for (const row of result.rows) {
    const expectedPreviousHash = previousHash;

    if ((row.previous_hash || null) !== expectedPreviousHash) {
      valid = false;
      break;
    }

    const payload = {
      actorId: row.actor_id,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id,
      details: row.details,
      previousHash: expectedPreviousHash,
      createdAt: new Date(row.created_at).toISOString()
    };

    const calculatedHash = createHash("sha256")
      .update(stableStringify(payload))
      .digest("hex");

    // Support the existing ticket creation record written
    // before stable JSON hashing was introduced.
    const legacyPayload = {
      ...payload,
      details: row.action === "TICKET_CREATED"
        ? {
            ticketNumber: row.details.ticketNumber,
            analyzerId: row.details.analyzerId
          }
        : row.details
    };

    const legacyHash = createHash("sha256")
      .update(JSON.stringify(legacyPayload))
      .digest("hex");

    if (calculatedHash !== row.entry_hash && legacyHash !== row.entry_hash) {
      valid = false;
      break;
    }

    previousHash = row.entry_hash;
  }

  res.json({
    valid,
    totalEntries: result.rows.length,
    message: valid
      ? "Audit log hash chain verified successfully."
      : "Audit log hash chain verification failed.",
    entries: result.rows
  });
}));

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error(JSON.stringify({ level: "error", message: err.message, time: new Date().toISOString() }));
  res.status(500).json({ error: "Internal server error" });
});

httpServer.listen(PORT, () => console.log(`LabCare API listening on ${PORT}`));
