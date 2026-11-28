# What Could Go Wrong - LabCare

| Risk | Potential impact | Current mitigation / remaining work |
|---|---|---|
| Customer sees another site's equipment | Confidentiality breach | Customer API queries are tenant-scoped. PostgreSQL Row-Level Security (RLS) and comprehensive tenant-isolation tests remain future work. |
| Duplicate telemetry creates duplicate work | Dispatch overload and noisy records | API ignores repeated device/sequence combinations using database conflict handling. Duplicate handling was verified through API and database checks. Automated concurrency tests remain future work. |
| Telemetry arrives out of sequence | Missing or incorrectly ordered device history | API accepts and stores late messages without allowing them to overwrite newer analyzer state. Analyzer detail API detects and reports missing sequence ranges. Automated recovery and replay are not implemented. |
| Invalid device message is discarded | Loss of diagnostic evidence | Invalid or rejected telemetry is recorded in dead_letters with its reason and payload. |
| High-severity error is not acted on | Prolonged analyzer downtime | High-severity telemetry can automatically create a ticket, with an existing-open-ticket check to prevent duplicate open alerts. Escalation and alert grouping remain future work. |
| Two dispatchers book the same engineer | Missed visit or wasted travel | PostgreSQL exclusion constraint prevents overlapping active bookings. An active-booking constraint also prevents duplicate active bookings for a ticket. An overlap rejection was tested. |
| Engineer loses notes while offline | Missing service evidence | Offline queue, conflict-safe synchronization and PWA support are not implemented. Offline readiness must not be claimed. |
| Tablet clock is incorrect | Incorrect event ordering | Simulator includes a +3-hour clock-skew scenario. Server receipt timestamps are available separately from device timestamps. Full offline event reconciliation remains future work. |
| Concurrent ticket changes overwrite each other | Incorrect service record | Ticket status changes use database transactions, row locking and expected-version checks. Stale updates are rejected with HTTP 409. General optimistic concurrency for other edits and offline conflict resolution remain incomplete. |
| SLA deadline is calculated incorrectly | Contract breach and delayed service | Full timezone-aware SLA and service-calendar calculations remain to be implemented and tested. |
| Notification is lost after server crash | Users miss operational updates | Durable notification outbox, retry worker and delivery tracking remain to be implemented. |
| Audit history is altered | Regulatory evidence cannot be trusted | Audit entries use SHA-256 hash chaining and a database trigger that prevents updates and deletes. Verification and immutability were tested. Audit coverage and atomic integration with every business transaction remain incomplete. |
| Weak or exposed credentials | Unauthorized access | Password hashing and environment-based configuration are used. Demo credentials are for local assessment only; production requires managed secrets and credential rotation. |
| SQL injection | Data disclosure or modification | Parameterized queries are used in implemented API database operations. Continue reviewing all database access paths. |
| Browser script injection | Account or session compromise | React escapes normal rendered text. Content Security Policy (CSP), broader security testing and production hardening remain future work. |
| Insufficient automated test coverage | Undetected regressions | Basic backend tests and frontend build checks exist. Comprehensive API, database integration, concurrency, role-permission and end-to-end tests remain incomplete. |
| Database or service failure | Portal downtime or data loss | Docker Compose runs the local services. Production backup, restore, monitoring and high-availability procedures are not implemented. |
