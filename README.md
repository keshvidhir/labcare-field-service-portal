# LabCare – Field Service and Installed-Base Portal

A full-stack application for the fictional Meridian Lab Systems scenario, covering installed-base management, telemetry monitoring, service operations, engineer dispatch and audit tracking.

## Technology Stack

- **Frontend:** React, TypeScript, Vite
- **Backend:** Node.js, TypeScript, Express
- **Database:** PostgreSQL 16
- **Authentication:** JWT and bcrypt password hashing
- **Real-time communication:** Socket.IO
- **Simulator:** TypeScript telemetry simulator
- **Offline Support:** PWA, Service Worker and IndexedDB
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

The PostgreSQL schema and seed data are initialized when the database volume is first created.

**Database caution:** The project uses a persistent Docker volume. Avoid `docker compose down -v` unless you intentionally want to delete the local database and all its data.

## Demo Accounts

All demo accounts use the password:

`LabCare@123`

| Role | Email |
|---|---|
| Customer Lab User | `customer.user@labcare.test` |
| Customer Lab Manager | `customer.manager@labcare.test` |
| Field Engineer | `engineer@labcare.test` |
| Dispatcher | `dispatcher@labcare.test` |
| Service Manager | `manager@labcare.test` |
| Auditor | `auditor@labcare.test` |

Additional field engineer accounts:

- `engineer2@labcare.test` through `engineer25@labcare.test`
- Password: `LabCare@123`
- Each account is associated with its own engineer record and region.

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
- Optimistic concurrency using ticket versions.
- Stale updates rejected with HTTP `409 Conflict`.

### 4. Offline Engineer PWA

- PWA manifest and service worker registration.
- Application-shell caching for offline page loading.
- Engineer-specific IndexedDB databases to isolate local data between accounts.
- Local caching of engineer ticket lists.
- Offline queue for ticket status updates and service notes.
- Automatic synchronization when connectivity returns.
- Backend synchronization endpoint at `POST /api/engineer/sync`.
- Event IDs and database uniqueness constraints for idempotent retries.
- Server-side ticket version checks to detect stale updates.
- Conflict events retained for review.

The PWA application shell and cached engineer jobs have been checked after disconnecting Wi-Fi. Backend synchronization and duplicate-event handling have also been tested independently.

### 5. Telemetry Processing

- API-based telemetry ingestion.
- Per-device sequence tracking.
- Duplicate message detection.
- Sequence-gap detection.
- Acceptance and storage of late/out-of-order messages, without allowing older messages to overwrite the latest analyzer state.
- Automatic high-severity telemetry ticket creation.
- Prevention of duplicate open telemetry tickets for the same analyzer.
- Simulator generating heartbeat, status and error messages.

The simulator includes scenarios for device flapping, duplicate messages, out-of-order messages, a buffered offline burst and device clock skew.

### 6. Dispatch Management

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

### 7. Audit Logging

- Audit records for ticket creation and ticket status changes.
- SHA-256 hash-linked audit entries.
- Previous-entry hash tracking.
- PostgreSQL trigger preventing audit record updates and deletions.
- Audit verification API.
- Frontend audit verification page.
- Display of verification status, entry count, actions, entity details and timestamps.

The audit endpoint successfully verified the tested records, and a direct database modification attempt was rejected by the immutability trigger.

### 8. Historical Service Data

- Seeded historical service records for all 300 analyzers.
- Synthetic quarterly maintenance records.
- Historical coverage for maintenance and service tracking.

Historical records are synthetic demonstration data and should not be interpreted as actual completed customer visits.

## Database Initialization

The initialization script is:

`backend/sql/init.sql`

It creates the application schema, seed data, audit tables and dispatch booking constraints.

The offline synchronization schema is maintained separately in:

`backend/sql/002-offline-sync.sql`

The existing database also contains the offline synchronization tables and indexes. On a fresh database, both SQL scripts must be applied in order.

The main initialization script was tested against a separate clean PostgreSQL database and successfully created the application schema and seed data.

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

Data access restrictions are currently enforced by the application backend.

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

The engineer PWA additionally uses a service worker and IndexedDB for local caching and queued updates.

## Verification and Tests

The following checks have been performed during development:

| Check | Result |
|---|---|
| Backend TypeScript compilation | Passed |
| Frontend production build | Passed |
| Simulator TypeScript compilation | Passed |
| Backend basic unit tests | Passed |
| Backend production dependency audit | 0 vulnerabilities |
| Simulator dependency audit | 0 vulnerabilities |
| Clean database initialization | Passed |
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
| PWA manifest and service worker | Verified |
| Engineer-specific IndexedDB storage | Implemented |
| Backend offline synchronization | Manually tested |
| Duplicate offline-event retry | Manually tested |
| Complete frontend offline-to-online synchronization | Tested |

## Features Not Included

The following features were kept outside the current implementation to prioritize the core field-service workflows:

- **Advanced SLA Automation:** Automated escalation rules, deadline countdowns, and notification workflows were not included. The focus was on ticket lifecycle management and service operations.
- **Complete Spare Parts Management:** Inventory tracking, stock reservations, and parts consumption workflows were not implemented, as they would require a separate inventory management workflow.
- **Full Customer Self-Service:** Advanced customer features such as service booking, document access, and detailed service request tracking were kept out of scope to prioritize the engineer and dispatcher workflows.
- **Advanced Offline Functionality:** Features such as offline file uploads, digital signatures, and complete conflict-resolution workflows were not included.

These decisions kept the implementation focused on the core requirements while leaving room for future extension.

## Assumptions and Design Decisions

- All organizations, sites, users, analyzers and service records are fictional.
- Demo credentials are intended for local development.
- PostgreSQL timestamps use `TIMESTAMPTZ`.
- API timestamps are returned in ISO format.
- The simulator sends messages through the backend API so ingestion validation is centralized.
- PostgreSQL constraints enforce dispatch booking overlap protection at the database level.
- Historical maintenance records are synthetic.

## Development

For local development outside Docker, refer to the individual `package.json` files in:

- `backend/`
- `frontend/`
- `simulator/`

The recommended startup method is Docker Compose.