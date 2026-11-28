# LabCare â€“ Field Service and Installed-Base Portal

A full-stack assessment project for the fictional Meridian Lab Systems scenario.

## Technology Stack

- **Frontend:** React, TypeScript, Vite
- **Backend:** Node.js, TypeScript, Express
- **Database:** PostgreSQL 16
- **Authentication:** JWT and bcrypt password hashing
- **Real-time communication:** Socket.IO
- **Simulator:** TypeScript telemetry simulator
- **Deployment:** Docker Compose

## Running the Application

### Prerequisites

- Docker Desktop
- Docker Compose

### Setup

1. Extract or clone the project.
2. Copy `.env.example` to `.env`.

   PowerShell:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Start the application:

   ```powershell
   docker compose up --build
   ```

4. Open the following URLs:

   | Service | URL |
   |---|---|
   | Frontend | http://localhost:5173 |
   | API health | http://localhost:4000/health |
   | API endpoint index | http://localhost:4000/api-docs |

The PostgreSQL schema and seed data are initialized automatically when the database volume is first created.

**Database caution:** The project uses a persistent Docker volume. Avoid `docker compose down -v` unless you intentionally want to delete the local database and all its data.

## Demo Accounts

All demo accounts use the password:

`LabCare@123`

These credentials are for fictional local development and assessment use only.

| Role | Email |
|---|---|
| Customer Lab User | customer.user@labcare.test |
| Customer Lab Manager | customer.manager@labcare.test |
| Field Engineer | engineer@labcare.test |
| Dispatcher | dispatcher@labcare.test |
| Service Manager | manager@labcare.test |
| Auditor | auditor@labcare.test |

## Implemented Features

### 1. Authentication and Access Control

- JWT-based login.
- Password hashing using bcrypt.
- Role-aware frontend navigation.
- Backend route authorization.
- Customer site-level access restrictions.
- Regional restrictions for applicable engineering and dispatch operations.
- Read-only auditor access to audit records.

### 2. Installed Base Management

- Seeded installed base containing 300 analyzers across 60 fictional sites.
- Four analyzer models.
- Analyzer search and filtering.
- Analyzer details, status and service history.
- Site and regional information.

### 3. Service Tickets

- Ticket listing and creation.
- Customer ticket creation with site-access validation.
- Ticket status updates with allowed-transition validation.
- Ticket comments with role and access checks.
- Service history entries for ticket status changes.

### 4. Telemetry Processing

- API-based telemetry ingestion.
- Per-device sequence tracking.
- Duplicate message detection.
- Sequence-gap detection.
- Acceptance and storage of late/out-of-order messages, without allowing older messages to overwrite the latest analyzer state.
- Automatic high-severity telemetry ticket creation.
- Prevention of duplicate open telemetry tickets for the same analyzer.
- Simulator generating heartbeat, status and error messages.

The simulator includes scenarios for device flapping, duplicate messages, out-of-order messages, a buffered offline burst and device clock skew.

These scenarios have been implemented, but the complete assessment telemetry matrix and automated ground-truth verification are not yet complete.

### 5. Dispatch Management

- Dispatch booking creation through the API.
- Dispatch booking listing.
- Engineer selection based on region and analyzer-model certification.
- Ticket assignment and status update when a booking is created.
- Booking validation for ticket status and engineer eligibility.
- PostgreSQL exclusion constraint to prevent overlapping active bookings for an engineer.
- Unique active-booking constraint to prevent multiple active bookings for the same ticket.
- Transactional booking creation and conflict responses.
- Frontend dispatch board with booking form and schedule table.
- Date and time selection with AM/PM support.

Backend booking creation, booking retrieval and overlapping-booking rejection have been tested.

The current interface is a booking board rather than a full drag-and-drop calendar.

### 6. Audit Logging

- Audit records for ticket creation and ticket status changes.
- SHA-256 hash-linked audit entries.
- Previous-entry hash tracking.
- PostgreSQL trigger preventing audit record updates and deletions.
- Audit verification API.
- Frontend audit verification page.
- Display of verification status, entry count, actions, entity details and timestamps.

The audit endpoint successfully verified the tested records, and a direct database modification attempt was rejected by the immutability trigger.

The audit implementation currently covers the instrumented ticket operations, not every application action. Audit writes are separate from the associated ticket transaction and are not yet fully atomic.

### 7. Historical Service Data

- Seeded historical service records for all 300 analyzers.
- Eight synthetic quarterly maintenance records per analyzer.
- Approximately two years of historical coverage.

Historical records are synthetic assessment data and should not be interpreted as actual completed customer visits.

## Database Initialization

The initialization script is:

`backend/sql/init.sql`

It creates the application schema, seed data, audit tables and dispatch booking constraints.

The initialization script was tested against a separate clean PostgreSQL database. It successfully created all 13 application tables and inserted 2,400 synthetic historical service records.

## Permissions Overview

| Role | Implemented access |
|---|---|
| Customer Lab User | Access to own-site analyzers and tickets; create own-site tickets |
| Customer Lab Manager | Customer-level access with the same base restrictions |
| Field Engineer | Region-scoped ticket and analyzer access; ticket status updates |
| Dispatcher | Dispatch booking operations and applicable regional restrictions |
| Service Manager | Service management, ticket operations and audit verification |
| Auditor | Read-only audit verification and permitted read access |

The API enforces role checks and tenant/region restrictions through application-level queries and middleware.

**PostgreSQL Row-Level Security (RLS) is not implemented.** Database-layer tenant isolation must be added before treating this as a production security architecture.

## Architecture

```text
              React + TypeScript
                      |
                 HTTP / API
                      |
              Express + TypeScript
                 /          \
                /            \
        PostgreSQL         Socket.IO
                |
        Telemetry Simulator
                |
         Telemetry API
```

The frontend communicates with the backend API. The backend handles authentication, authorization, business logic and database operations. The simulator sends device messages through the telemetry API.

## Verification and Tests

The following checks have been performed during development:

| Check | Result |
|---|---|
| Backend TypeScript compilation | Passed |
| Frontend production build | Passed |
| Simulator TypeScript compilation | Passed |
| Backend basic unit tests | 2 passed |
| Backend production dependency audit | 0 vulnerabilities |
| Simulator dependency audit | 0 vulnerabilities |
| Clean database initialization | Passed |
| Historical service-data seed | 2,400 records verified |
| API health check | Passed |
| Audit hash-chain verification | Passed for tested records |
| Audit record modification protection | Passed |
| Telemetry duplicate detection | Tested |
| Telemetry sequence-gap handling | Tested |
| Telemetry late/out-of-order acceptance and latest-state protection | Tested |
| High-severity telemetry ticket deduplication | Tested |
| Dispatch booking creation and retrieval | Tested |
| Dispatch overlapping-booking rejection | Tested |
| Frontend dispatch board | Built and deployed |
| Frontend audit verification page | Built and verified |

These checks do not constitute a complete integration or end-to-end test suite.

## Known Limitations and Remaining Work

The following assessment requirements remain incomplete or require additional verification:

- Full SLA calculations, business calendars, time zones, countdowns and escalation.
- Complete offline PWA workflow, IndexedDB event queue and conflict-resolution interface.
- Automated recovery and replay of missing telemetry messages; late/out-of-order messages are stored, and sequence gaps are reported, but automatic replay is not implemented.
- Full telemetry scenario matrix and automated ground-truth validation.
- Complete preventive maintenance planning and completion workflow.
- Durable notification outbox, retries and reconnect-safe notification handling.
- Comprehensive automated concurrency tests for simultaneous ticket edits; optimistic version checks and stale-update HTTP 409 responses are implemented and manually verified.
- Audit logging for all relevant application operations and atomic audit writes.
- PostgreSQL Row-Level Security policies.
- Spare-parts inventory, transfers and offline consumption.
- Full dispatch calendar, live multi-dispatcher refresh and booking lifecycle management.
- Comprehensive API integration, frontend component and browser E2E tests.
- Performance benchmarking, load testing, Lighthouse measurements and p95 latency reporting.
- Complete API documentation using an OpenAPI/Swagger specification.
- Final demonstration recording and complete assessment submission package.

No performance figures are claimed because a formal benchmark has not yet been completed.

## Assumptions and Design Decisions

- All organizations, sites, users, analyzers and service records are fictional.
- Demo credentials are intended only for local assessment use.
- PostgreSQL timestamps use `TIMESTAMPTZ`.
- API timestamps are returned in ISO format.
- The simulator sends messages through the backend API so ingestion validation is centralized.
- PostgreSQL constraints enforce dispatch booking overlap protection at the database level.
- Historical maintenance records are explicitly labelled synthetic.

## Development

For local development outside Docker, refer to the individual `package.json` files in:

- `backend/`
- `frontend/`
- `simulator/`

The recommended assessment startup method is Docker Compose.
