CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS sites (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  address TEXT NOT NULL,
  timezone TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_email TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('CUSTOMER_USER','CUSTOMER_MANAGER','ENGINEER','DISPATCHER','SERVICE_MANAGER','AUDITOR')),
  site_id INTEGER REFERENCES sites(id),
  region TEXT
);

CREATE TABLE IF NOT EXISTS analyzer_models (
  id SERIAL PRIMARY KEY,
  name TEXT UNIQUE NOT NULL,
  maintenance_interval_days INTEGER NOT NULL,
  typical_faults TEXT[] NOT NULL DEFAULT '{}',
  parts_list TEXT[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS analyzers (
  id SERIAL PRIMARY KEY,
  serial_number TEXT UNIQUE NOT NULL,
  model_id INTEGER NOT NULL REFERENCES analyzer_models(id),
  site_id INTEGER NOT NULL REFERENCES sites(id),
  firmware TEXT NOT NULL,
  install_date DATE NOT NULL,
  contract_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Online',
  last_heartbeat TIMESTAMPTZ,
  last_seq BIGINT NOT NULL DEFAULT 0,
  next_maintenance DATE NOT NULL
);

CREATE TABLE IF NOT EXISTS engineers (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  name TEXT NOT NULL,
  region TEXT NOT NULL,
  home_location TEXT NOT NULL,
  working_hours TEXT NOT NULL DEFAULT '08:00-18:00',
  certified_models TEXT[] NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS error_codes (
  code TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  severity TEXT NOT NULL,
  suggested_action TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_number TEXT UNIQUE NOT NULL,
  analyzer_id INTEGER NOT NULL REFERENCES analyzers(id),
  site_id INTEGER NOT NULL REFERENCES sites(id),
  created_by INTEGER REFERENCES users(id),
  assigned_engineer_id INTEGER REFERENCES engineers(id),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'Medium',
  status TEXT NOT NULL DEFAULT 'New',
  source TEXT NOT NULL DEFAULT 'Customer',
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ticket_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES tickets(id),
  user_id INTEGER REFERENCES users(id),
  comment TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_history (
  id SERIAL PRIMARY KEY,
  analyzer_id INTEGER NOT NULL REFERENCES analyzers(id),
  ticket_id UUID REFERENCES tickets(id),
  summary TEXT NOT NULL,
  serviced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS telemetry_messages (
  id BIGSERIAL PRIMARY KEY,
  device_id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  message_type TEXT NOT NULL,
  code TEXT,
  severity TEXT,
  device_time TIMESTAMPTZ,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  payload JSONB NOT NULL,
  UNIQUE(device_id, seq)
);

CREATE TABLE IF NOT EXISTS dead_letters (
  id BIGSERIAL PRIMARY KEY,
  payload JSONB NOT NULL,
  reason TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_analyzers_site ON analyzers(site_id);
CREATE INDEX IF NOT EXISTS idx_analyzers_status ON analyzers(status);
CREATE INDEX IF NOT EXISTS idx_tickets_site_created ON tickets(site_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_telemetry_device_seq ON telemetry_messages(device_id, seq);

-- Reproducible fictional seed data. Passwords are bcrypt hashes of LabCare@123.
INSERT INTO sites(name, region, address, timezone, contact_name, contact_email)
SELECT 'Northstar General Hospital', 'North', '12 Fictional Avenue, Northport', 'Asia/Kolkata', 'Aarav Mehta', 'lab@northstar.test'
WHERE NOT EXISTS (SELECT 1 FROM sites);

INSERT INTO sites(name, region, address, timezone, contact_name, contact_email)
SELECT 'Riverbend Diagnostics ' || n, CASE WHEN n % 4 = 0 THEN 'West' WHEN n % 4 = 1 THEN 'North' WHEN n % 4 = 2 THEN 'South' ELSE 'East' END,
       n || ' Sample Road, Fiction City', CASE WHEN n % 3 = 0 THEN 'Europe/London' WHEN n % 3 = 1 THEN 'Asia/Kolkata' ELSE 'America/New_York' END,
       'Contact ' || n, 'contact' || n || '@riverbend.test'
FROM generate_series(2,60) n
WHERE NOT EXISTS (SELECT 1 FROM sites WHERE id = n);

INSERT INTO analyzer_models(name, maintenance_interval_days, typical_faults, parts_list)
VALUES
('Meridian Nova 100', 180, ARRAY['Sample flow interruption','Optical alignment'], ARRAY['P-1001','P-1002']),
('Meridian Nova 200', 180, ARRAY['Temperature drift','Reagent sensor'], ARRAY['P-2001','P-2002']),
('Meridian Atlas X', 365, ARRAY['Pump pressure','Calibration failure'], ARRAY['P-3001','P-3002']),
('Meridian Helix Pro', 90, ARRAY['Cooling fault','Barcode reader'], ARRAY['P-4001','P-4002'])
ON CONFLICT (name) DO NOTHING;

INSERT INTO error_codes(code, description, severity, suggested_action)
SELECT 'E-' || (200 + n), 'Simulated analyzer fault ' || n,
       CASE WHEN n % 5 = 0 THEN 'high' WHEN n % 2 = 0 THEN 'medium' ELSE 'low' END,
       'Review device diagnostics and follow the model service procedure.'
FROM generate_series(1,30) n
ON CONFLICT (code) DO NOTHING;

INSERT INTO users(name,email,password_hash,role,site_id,region)
VALUES
('Customer User','customer.user@labcare.test',crypt('LabCare@123', gen_salt('bf')),'CUSTOMER_USER',1,'North'),
('Customer Manager','customer.manager@labcare.test',crypt('LabCare@123', gen_salt('bf')),'CUSTOMER_MANAGER',1,'North'),
('Field Engineer','engineer@labcare.test',crypt('LabCare@123', gen_salt('bf')),'ENGINEER',NULL,'North'),
('Dispatcher','dispatcher@labcare.test',crypt('LabCare@123', gen_salt('bf')),'DISPATCHER',NULL,'North'),
('Service Manager','manager@labcare.test',crypt('LabCare@123', gen_salt('bf')),'SERVICE_MANAGER',NULL,NULL),
('Auditor','auditor@labcare.test',crypt('LabCare@123', gen_salt('bf')),'AUDITOR',NULL,NULL)
ON CONFLICT (email) DO NOTHING;

-- Create one login account for each field engineer.
INSERT INTO users(name,email,password_hash,role,site_id,region)
SELECT
    'Field Engineer ' || n,
    'engineer' || n || '@labcare.test',
    crypt('LabCare@123', gen_salt('bf')),
    'ENGINEER',
    NULL,
    CASE
        WHEN n % 4 = 0 THEN 'West'
        WHEN n % 4 = 1 THEN 'North'
        WHEN n % 4 = 2 THEN 'South'
        ELSE 'East'
    END
FROM generate_series(2,25) n
ON CONFLICT (email) DO NOTHING;

-- Link each engineer to their own login account.
INSERT INTO engineers(user_id,name,region,home_location,working_hours,certified_models)
SELECT
    u.id,
    'Engineer ' || n,
    CASE
        WHEN n % 4 = 0 THEN 'West'
        WHEN n % 4 = 1 THEN 'North'
        WHEN n % 4 = 2 THEN 'South'
        ELSE 'East'
    END,
    'Fictional Base ' || n,
    '08:00-18:00',
    ARRAY[
        'Meridian Nova 100',
        'Meridian Nova 200',
        'Meridian Atlas X',
        'Meridian Helix Pro'
    ]
FROM generate_series(1,25) n
JOIN users u ON u.email = CASE
    WHEN n = 1 THEN 'engineer@labcare.test'
    ELSE 'engineer' || n || '@labcare.test'
END
WHERE NOT EXISTS (SELECT 1 FROM engineers);

INSERT INTO analyzers(serial_number,model_id,site_id,firmware,install_date,contract_type,status,last_heartbeat,next_maintenance)
SELECT 'MLS-' || lpad(n::text,5,'0'),
       ((n - 1) % 4) + 1,
       ((n - 1) % 60) + 1,
       'v' || (1 + n % 3) || '.' || (n % 10) || '.0',
       CURRENT_DATE - ((n % 700) + 30),
       CASE WHEN n % 3 = 0 THEN 'Warranty' WHEN n % 3 = 1 THEN 'Gold' ELSE 'Silver' END,
       CASE WHEN n % 17 = 0 THEN 'Offline' ELSE 'Online' END,
       NOW() - ((n % 100) || ' minutes')::interval,
       CURRENT_DATE + ((n % 180) - 30)
FROM generate_series(1,300) n
ON CONFLICT (serial_number) DO NOTHING;

INSERT INTO tickets(ticket_number,analyzer_id,site_id,title,description,priority,status,source)
SELECT 'LC-' || lpad(n::text,5,'0'), n, ((n - 1) % 60) + 1,
       CASE WHEN n % 3 = 0 THEN 'Unexpected analyzer warning' ELSE 'Preventive inspection request' END,
       'Fictional seeded service record for demonstration.', CASE WHEN n % 4 = 0 THEN 'High' ELSE 'Medium' END,
       CASE WHEN n % 3 = 0 THEN 'Assigned' ELSE 'New' END, 'Seed'
FROM generate_series(1,18) n
ON CONFLICT (ticket_number) DO NOTHING;

INSERT INTO service_history(analyzer_id, summary, serviced_at)
SELECT
    a.id,
    'Synthetic historical quarterly maintenance record',
    NOW() - (h * INTERVAL '3 months')
FROM analyzers a
CROSS JOIN generate_series(1, 8) AS h
WHERE NOT EXISTS (
    SELECT 1
    FROM service_history sh
    WHERE sh.analyzer_id = a.id
      AND sh.summary = 'Synthetic historical quarterly maintenance record'
      AND sh.serviced_at = NOW() - (h * INTERVAL '3 months')
);

-- =========================================================
-- AUDIT LOG: immutable, hash-chained audit records
-- =========================================================

CREATE TABLE IF NOT EXISTS audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_id INTEGER REFERENCES users(id),
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(100) NOT NULL,
    entity_id VARCHAR(100),
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    previous_hash CHAR(64),
    entry_hash CHAR(64) NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
ON audit_logs(created_at DESC);

CREATE OR REPLACE FUNCTION prevent_audit_log_modification()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Audit log entries cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_immutable ON audit_logs;

CREATE TRIGGER audit_log_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW
EXECUTE FUNCTION prevent_audit_log_modification();

-- =========================================================
-- DISPATCH: prevent overlapping engineer appointments
-- =========================================================

CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS dispatch_bookings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES tickets(id),
    engineer_id INTEGER NOT NULL REFERENCES engineers(id),
    scheduled_start TIMESTAMPTZ NOT NULL,
    scheduled_end TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'Scheduled'
        CHECK (
            status IN (
                'Scheduled',
                'In Progress',
                'Completed',
                'Cancelled'
            )
        ),
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT valid_booking_duration
        CHECK (scheduled_end > scheduled_start),

    CONSTRAINT no_engineer_booking_overlap
        EXCLUDE USING gist (
            engineer_id WITH =,
            tstzrange(scheduled_start, scheduled_end, '[)') WITH &&
        )
        WHERE (status IN ('Scheduled', 'In Progress'))
);

CREATE INDEX IF NOT EXISTS idx_dispatch_bookings_ticket
ON dispatch_bookings(ticket_id);

CREATE INDEX IF NOT EXISTS idx_dispatch_bookings_engineer_start
ON dispatch_bookings(engineer_id, scheduled_start);

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_booking_per_ticket
ON dispatch_bookings(ticket_id)
WHERE status IN ('Scheduled', 'In Progress');
