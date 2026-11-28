import { useEffect, useMemo, useState } from "react";
import {
  Activity, Bell, Building2, ClipboardList, Cpu, LogOut,
  Search, ShieldCheck, Wrench, CalendarDays
} from "lucide-react";
import { api } from "./api";
import EngineerOfflineJobs from "./EngineerOfflineJobs";

type User = {
  id: number;
  name: string;
  email: string;
  role: string;
  site_id: number | null;
  region: string | null;
};

type Analyzer = {
  id: number;
  serial_number: string;
  model: string;
  site: string;
  region: string;
  firmware: string;
  status: string;
  contract_type: string;
  install_date: string;
  next_maintenance: string;
};

type Ticket = {
  id: string;
  ticket_number: string;
  title: string;
  description: string;
  priority: string;
  status: string;
  version: number;
  source: string;
  serial_number: string;
  site: string;
  created_at: string;
};

type Engineer = {
  id: number;
  name: string;
  region: string;
  certified_models: string[];
};

type Booking = {
  id: string;
  ticket_id: string;
  ticket_number: string;
  ticket_title: string;
  priority: string;
  engineer_id: number;
  engineer_name: string;
  scheduled_start: string;
  scheduled_end: string;
  status: string;
  site_name: string;
  region: string;
};

type AuditEntry = {
  id: number;
  actor_id: number | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  previous_hash: string | null;
  entry_hash: string;
  created_at: string;
};

type AuditResult = {
  valid: boolean;
  totalEntries: number;
  message: string;
  entries: AuditEntry[];
};

const demoUsers = [
  ["Customer Lab User", "customer.user@labcare.test"],
  ["Customer Lab Manager", "customer.manager@labcare.test"],
  ["Field Engineer", "engineer@labcare.test"],
  ["Dispatcher", "dispatcher@labcare.test"],
  ["Service Manager", "manager@labcare.test"],
  ["Auditor", "auditor@labcare.test"]
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [email, setEmail] = useState("manager@labcare.test");
  const [password, setPassword] = useState("LabCare@123");
  const [page, setPage] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get("page") === "analyzers"
      ? "Installed base"
      : "Dashboard";
  });

  const [analyzers, setAnalyzers] = useState<Analyzer[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [selected, setSelected] = useState<any>(null);

  const [query, setQuery] = useState(
    () => new URLSearchParams(window.location.search).get("q") || ""
  );

  const [status, setStatus] = useState(() => {
    const value = new URLSearchParams(window.location.search).get("status");
    return value === "Online" || value === "Offline" ? value : "";
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  // Dispatch board state
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [engineers, setEngineers] = useState<Engineer[]>([]);
  const [dispatchLoading, setDispatchLoading] = useState(false);
  const [auditResult, setAuditResult] = useState<AuditResult | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState("");
  const [selectedTicket, setSelectedTicket] = useState("");
  const [selectedEngineer, setSelectedEngineer] = useState("");
  const [scheduledStart, setScheduledStart] = useState("");
  const [scheduledEnd, setScheduledEnd] = useState("");

  // Keep Installed Base filters in the URL so they can be shared.
  useEffect(() => {
    if (!user) return;

    const params = new URLSearchParams(window.location.search);
    const isAnalyzerPage =
      page === "Installed base" || page === "Analyzer details";

    if (isAnalyzerPage) {
      params.set("page", "analyzers");

      if (query.trim()) {
        params.set("q", query.trim());
      } else {
        params.delete("q");
      }

      if (status) {
        params.set("status", status);
      } else {
        params.delete("status");
      }
    } else {
      params.delete("page");
      params.delete("q");
      params.delete("status");
    }

    const search = params.toString();

    const newUrl =
      `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`;

    const currentUrl =
      `${window.location.pathname}${window.location.search}${window.location.hash}`;

    if (newUrl !== currentUrl) {
      window.history.replaceState(
        window.history.state,
        "",
        newUrl
      );
    }
  }, [user, page, query, status]);

  const [dashboard, setDashboard] = useState({
    analyzers: 0,
    offline: 0,
    tickets: 0
  });

  async function load() {
    try {
      const [a, t] = await Promise.all([
        api.get("/analyzers"),
        api.get("/tickets")
      ]);

      setAnalyzers(a.data);
      setTickets(t.data);
      setError("");
    } catch (e: any) {
      setError(e.response?.data?.error || "Could not load application data.");
    }
  }

  async function loadDispatch() {
    setDispatchLoading(true);

    try {
      const [bookingResult, engineerResult] = await Promise.all([
        api.get("/dispatch/bookings"),
        api.get("/dispatch/engineers")
      ]);

      setBookings(bookingResult.data);
      setEngineers(engineerResult.data);
      setError("");
    } catch (e: any) {
      setError(
        e.response?.data?.error ||
        "Could not load dispatch information."
      );
    } finally {
      setDispatchLoading(false);
    }
  }

  async function checkAuditLog() {
    setAuditLoading(true);
    setAuditError("");
    setAuditResult(null);

    try {
      const response = await api.get("/audit");
      setAuditResult(response.data);
    } catch (e: any) {
      setAuditError(
        e.response?.data?.error || "Could not verify the audit log."
      );
    } finally {
      setAuditLoading(false);
    }
  }

  useEffect(() => {
    const token = localStorage.getItem("labcare_token");
    const saved = localStorage.getItem("labcare_user");

    if (token && saved) {
      setUser(JSON.parse(saved));
    }
  }, []);

  useEffect(() => {
    if (user) load();
  }, [user]);

  useEffect(() => {
    if (!user) return;

    const timer = window.setInterval(load, 20000);
    return () => window.clearInterval(timer);
  }, [user]);

  useEffect(() => {
    if (user && page === "Dispatch board") {
      loadDispatch();
    }
  }, [user, page]);

  useEffect(() => {
    if (user) {
      api.get("/dashboard")
        .then(r => setDashboard(r.data))
        .catch(() => {});
    }
  }, [user, analyzers, tickets]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");

    try {
      const result = await api.post("/auth/login", {
        email,
        password
      });

      localStorage.setItem("labcare_token", result.data.token);
      localStorage.setItem("labcare_user", JSON.stringify(result.data.user));

      setUser(result.data.user);
      setPage("Dashboard");
    } catch (e: any) {
      setError(e.response?.data?.error || "Login failed.");
    } finally {
      setBusy(false);
    }
  }

  function logout() {
    localStorage.removeItem("labcare_token");
    localStorage.removeItem("labcare_user");

    setUser(null);
    setAnalyzers([]);
    setTickets([]);
    setBookings([]);
    setEngineers([]);
  }

  async function openAnalyzer(a: Analyzer) {
    try {
      const result = await api.get(`/analyzers/${a.id}`);
      setSelected(result.data);
      setPage("Analyzer details");
    } catch (e: any) {
      setError(e.response?.data?.error || "Could not load analyzer.");
    }
  }

  async function createTicket(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const form = e.currentTarget;
    const data = new FormData(form);

    try {
      await api.post("/tickets", {
        analyzerId: Number(data.get("analyzerId")),
        title: data.get("title"),
        description: data.get("description"),
        priority: data.get("priority")
      });

      setNotice("Ticket created successfully.");
      form.reset();

      await load();
      setPage("Tickets");
    } catch (e: any) {
      setError(e.response?.data?.error || "Ticket could not be created.");
    }
  }

  async function changeStatus(ticket: Ticket, newStatus: string) {
    try {
      setError("");

      await api.patch(`/tickets/${ticket.id}/status`, {
        status: newStatus,
        expectedVersion: ticket.version
      });

      setNotice(`Ticket ${ticket.ticket_number} updated.`);
      await load();
    } catch (e: any) {
      setError(
        e.response?.data?.error || "Status update failed."
      );
    }
  }

  async function createBooking(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setNotice("");

    if (!selectedTicket || !selectedEngineer ||
        !scheduledStart || !scheduledEnd) {
      setError("Please complete all booking fields.");
      return;
    }

    const start = new Date(scheduledStart);
    const end = new Date(scheduledEnd);

    if (isNaN(start.getTime()) || isNaN(end.getTime()) || end <= start) {
      setError("Booking end time must be after start time.");
      return;
    }

    setBusy(true);

    try {
      const result = await api.post("/dispatch/bookings", {
        ticketId: selectedTicket,
        engineerId: Number(selectedEngineer),
        scheduledStart: start.toISOString(),
        scheduledEnd: end.toISOString()
      });

      setNotice(result.data.message || "Dispatch booking created successfully.");

      setSelectedTicket("");
      setSelectedEngineer("");
      setScheduledStart("");
      setScheduledEnd("");

      await Promise.all([loadDispatch(), load()]);
    } catch (e: any) {
      setError(
        e.response?.data?.error ||
        "Could not create dispatch booking."
      );
    } finally {
      setBusy(false);
    }
  }

  const filtered = useMemo(
    () => analyzers.filter(a =>
      `${a.serial_number} ${a.model} ${a.site} ${a.region}`
        .toLowerCase()
        .includes(query.toLowerCase()) &&
      (!status || a.status === status)
    ),
    [analyzers, query, status]
  );

  const availableTickets = tickets.filter(t =>
    !["Resolved", "Closed"].includes(t.status) &&
    !bookings.some(b =>
      b.ticket_id === t.id &&
      ["Scheduled", "In Progress"].includes(b.status)
    )
  );

  const selectedTicketData = tickets.find(
    t => t.id === selectedTicket
  );

  const selectedAnalyzer = analyzers.find(
    a => a.serial_number === selectedTicketData?.serial_number
  );

  const eligibleEngineers = selectedAnalyzer
    ? engineers.filter(e =>
        e.region === selectedAnalyzer.region &&
        e.certified_models.includes(selectedAnalyzer.model)
      )
    : [];

  const activeBookings = bookings.filter(b =>
    ["Scheduled", "In Progress"].includes(b.status)
  );

  const isCustomer = ["CUSTOMER_USER", "CUSTOMER_MANAGER"]
    .includes(user?.role || "");

  if (!user) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="brand-mark"><Activity size={24} /></div>
          <p className="eyebrow">MERIDIAN LAB SYSTEMS</p>
          <h1>LabCare</h1>
          <p className="muted">Field Service & Installed-Base Portal</p>

          <form onSubmit={login} className="form-stack">
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
              />
            </label>

            <label>
              Password
              <input
                type="password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </label>

            {error && <p className="error">{error}</p>}

            <button className="primary" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
          </form>

          <details>
            <summary>Demo accounts</summary>
            <div className="demo-list">
              {demoUsers.map(([role, mail]) => (
                <button key={mail} onClick={() => setEmail(mail)}>
                  {role}<span>{mail}</span>
                </button>
              ))}
            </div>
            <small>Demo password: LabCare@123</small>
          </details>
        </section>
      </main>
    );
  }

  const nav = [
    ["Dashboard", "dashboard"],
    ["Installed base", "analyzers"],
    ["Tickets", "tickets"],
    ["Create ticket", "create"],
    ["Dispatch board", "dispatch"],
    ["Engineer jobs", "jobs"],
    ["Maintenance", "maintenance"],
    ["Audit", "audit"]
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Activity size={20} /></div>
          <div>
            <strong>LabCare</strong>
            <small>MERIDIAN LAB SYSTEMS</small>
          </div>
        </div>

        <div className="side-label">WORKSPACE</div>

        {nav.filter(([label]) => {
          if (isCustomer) {
            return [
              "Dashboard", "Installed base", "Tickets", "Create ticket"
            ].includes(label);
          }

          if (user.role === "AUDITOR") {
            return [
              "Dashboard", "Installed base", "Tickets", "Audit"
            ].includes(label);
          }

          if (user.role === "ENGINEER") {
            return [
              "Dashboard", "Installed base", "Tickets",
              "Engineer jobs", "Maintenance"
            ].includes(label);
          }

          return true;
        }).map(([label, key]) => (
          <button
            className={`nav-item ${page === label ? "active" : ""}`}
            key={key}
            onClick={() => {
              setPage(label);
              setSelected(null);
              setError("");
            }}
          >
            {label === "Dashboard" ? <Activity size={17} /> :
              label === "Installed base" ? <Cpu size={17} /> :
              label === "Tickets" ? <ClipboardList size={17} /> :
              label === "Dispatch board" ? <Building2 size={17} /> :
              label === "Audit" ? <ShieldCheck size={17} /> :
              <Wrench size={17} />}
            {label}
          </button>
        ))}

        <div className="sidebar-bottom">
          <div className="user-chip">
            <div className="avatar">{user.name.slice(0, 1)}</div>
            <div>
              <strong>{user.name}</strong>
              <small>{user.role.replace(/_/g, " ")}</small>
            </div>
          </div>

          <button className="logout" onClick={logout}>
            <LogOut size={16} /> Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="muted">Workspace / </span>
            <strong>{page}</strong>
          </div>

          <div className="top-actions">
            <span className="online-dot"></span>
            System connected
            <Bell size={18} />
          </div>
        </header>

        <div className="content">
          {error && (
            <div className="alert error">
              {error}
              <button onClick={() => setError("")}>Dismiss</button>
            </div>
          )}

          {notice && (
            <div className="alert success">
              {notice}
              <button onClick={() => setNotice("")}>Dismiss</button>
            </div>
          )}

          {page === "Dashboard" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">OVERVIEW</p>
                  <h1>Good day, {user.name.split(" ")[0]}</h1>
                  <p className="muted">
                    Here is the current service operation overview.
                  </p>
                </div>
                <span className="date-pill">
                  {new Date().toLocaleDateString()}
                </span>
              </div>

              <div className="stats-grid">
                <Stat title="Installed analyzers" value={dashboard.analyzers} icon={<Cpu />} />
                <Stat title="Offline analyzers" value={dashboard.offline} icon={<Activity />} tone="red" />
                <Stat title="Service tickets" value={dashboard.tickets} icon={<ClipboardList />} />
              </div>

              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Recent service tickets</h2>
                    <p className="muted">
                      Latest activity across your permitted scope
                    </p>
                  </div>
                  <button className="text-button" onClick={() => setPage("Tickets")}>
                    View all →
                  </button>
                </div>
                <TicketTable tickets={tickets.slice(0, 6)} onStatus={changeStatus} role={user.role} />
              </section>
            </>
          )}

          {page === "Installed base" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">ASSET MANAGEMENT</p>
                  <h1>Installed base</h1>
                  <p className="muted">
                    Search and inspect registered laboratory analyzers.
                  </p>
                </div>
                <span className="count-pill">{filtered.length} analyzers</span>
              </div>

              <div className="toolbar">
                <div className="searchbox">
                  <Search size={17} />
                  <input
                    placeholder="Search serial, model, site or region…"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                  />
                </div>

                <select
                  value={status}
                  onChange={e => setStatus(e.target.value)}
                >
                  <option value="">All statuses</option>
                  <option>Online</option>
                  <option>Offline</option>
                </select>
              </div>

              <section className="panel">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Serial number</th>
                        <th>Analyzer model</th>
                        <th>Customer site</th>
                        <th>Region</th>
                        <th>Status</th>
                        <th>Contract</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map(a => (
                        <tr key={a.id} onClick={() => openAnalyzer(a)} className="click-row">
                          <td className="mono">{a.serial_number}</td>
                          <td>{a.model}</td>
                          <td>{a.site}</td>
                          <td>{a.region}</td>
                          <td><Status value={a.status} /></td>
                          <td>{a.contract_type}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {filtered.length === 0 && <Empty text="No analyzers match these filters." />}
                </div>
              </section>
            </>
          )}

          {page === "Analyzer details" && selected && (
            <>
              <button className="back" onClick={() => setPage("Installed base")}>
                ← Back to installed base
              </button>

              <div className="page-heading">
                <div>
                  <p className="eyebrow">ANALYZER RECORD</p>
                  <h1>{selected.serial_number}</h1>
                  <p className="muted">{selected.model} · {selected.site}</p>
                </div>
                <Status value={selected.status} />
              </div>

              <div className="detail-grid">
                <Info label="Firmware" value={selected.firmware} />
                <Info label="Region" value={selected.region} />
                <Info label="Contract" value={selected.contract_type} />
                <Info label="Install date" value={String(selected.install_date).slice(0, 10)} />
                <Info label="Next maintenance" value={String(selected.next_maintenance).slice(0, 10)} />
                <Info label="Last sequence" value={String(selected.last_seq)} />
              </div>

              <section className="panel">
                <h2>Service history</h2>
                {selected.history?.map((h: any) => (
                  <div className="history-item" key={h.id}>
                    <span className="timeline-dot"></span>
                    <div>
                      <strong>{h.summary}</strong>
                      <small>{new Date(h.serviced_at).toLocaleString()}</small>
                    </div>
                  </div>
                ))}
              </section>

              <button className="primary compact" onClick={() => setPage("Create ticket")}>
                Raise service ticket
              </button>
            </>
          )}

          {page === "Tickets" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">SERVICE MANAGEMENT</p>
                  <h1>Service tickets</h1>
                  <p className="muted">
                    Track issues, assignments and service progress.
                  </p>
                </div>
                <button className="primary compact" onClick={() => setPage("Create ticket")}>
                  + New ticket
                </button>
              </div>

              <EngineerOfflineJobs userId={user.id} />
            </>
          )}

          {page === "Create ticket" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">SERVICE REQUEST</p>
                  <h1>Raise a ticket</h1>
                  <p className="muted">
                    Report an issue with an installed analyzer.
                  </p>
                </div>
              </div>

              <section className="panel form-panel">
                <form className="form-stack" onSubmit={createTicket}>
                  <label>
                    Analyzer
                    <select name="analyzerId" required defaultValue="">
                      <option value="" disabled>Select analyzer</option>
                      {analyzers.map(a => (
                        <option value={a.id} key={a.id}>
                          {a.serial_number} – {a.model} ({a.site})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Issue title
                    <input name="title" required minLength={3} placeholder="e.g. Analyzer is showing a flow error" />
                  </label>

                  <label>
                    Description
                    <textarea name="description" required minLength={5} rows={4} placeholder="Describe the issue and any symptoms…" />
                  </label>

                  <label>
                    Priority
                    <select name="priority">
                      <option>Low</option>
                      <option defaultValue="Medium">Medium</option>
                      <option>High</option>
                      <option>Critical</option>
                    </select>
                  </label>

                  <button className="primary">Submit service request</button>
                </form>
              </section>
            </>
          )}

          {page === "Dispatch board" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">FIELD OPERATIONS</p>
                  <h1>Dispatch board</h1>
                  <p className="muted">
                    Schedule engineers and manage field service appointments.
                  </p>
                </div>

                <button
                  className="secondary"
                  onClick={loadDispatch}
                  disabled={dispatchLoading}
                >
                  {dispatchLoading ? "Refreshing…" : "Refresh schedule"}
                </button>
              </div>

              <div className="stats-grid">
                <Stat
                  title="Active bookings"
                  value={activeBookings.length}
                  icon={<CalendarDays />}
                />
                <Stat
                  title="Available tickets"
                  value={availableTickets.length}
                  icon={<ClipboardList />}
                />
                <Stat
                  title="Engineers"
                  value={engineers.length}
                  icon={<Wrench />}
                />
              </div>

              {["DISPATCHER", "SERVICE_MANAGER"].includes(user.role) && (
                <section className="panel form-panel">
                  <div className="panel-head">
                    <div>
                      <h2>Create dispatch booking</h2>
                      <p className="muted">
                        Assign an eligible engineer to an open service ticket.
                      </p>
                    </div>
                  </div>

                  <form className="form-stack" onSubmit={createBooking}>
                    <label>
                      Service ticket
                      <select
                        value={selectedTicket}
                        onChange={e => {
                          setSelectedTicket(e.target.value);
                          setSelectedEngineer("");
                        }}
                        required
                      >
                        <option value="">Select an open ticket</option>
                        {availableTickets.map(t => (
                          <option key={t.id} value={t.id}>
                            {t.ticket_number} — {t.serial_number} — {t.title}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label>
                      Engineer
                      <select
                        value={selectedEngineer}
                        onChange={e => setSelectedEngineer(e.target.value)}
                        required
                      >
                        <option value="">Select an eligible engineer</option>
                        {eligibleEngineers.map(e => (
                          <option key={e.id} value={e.id}>
                            {e.name} — {e.region}
                          </option>
                        ))}
                      </select>
                    </label>

                    <DateTimeField
                      label="Scheduled start"
                      value={scheduledStart}
                      onChange={setScheduledStart}
                    />

                    <DateTimeField
                      label="Scheduled end"
                      value={scheduledEnd}
                      onChange={setScheduledEnd}
                    />

                    <p className="muted">
                      The server checks engineer region, analyzer-model
                      certification and overlapping bookings before saving.
                    </p>

                    <button className="primary" disabled={busy}>
                      {busy ? "Creating booking…" : "Create booking"}
                    </button>
                  </form>
                </section>
              )}

              <section className="panel">
                <div className="panel-head">
                  <div>
                    <h2>Scheduled service bookings</h2>
                    <p className="muted">
                      Confirmed engineer assignments and appointment times.
                    </p>
                  </div>
                  <span className="count-pill">
                    {bookings.length} bookings
                  </span>
                </div>

                {dispatchLoading ? (
                  <Empty text="Loading dispatch schedule…" />
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Ticket</th>
                          <th>Issue</th>
                          <th>Engineer</th>
                          <th>Site</th>
                          <th>Region</th>
                          <th>Start</th>
                          <th>End</th>
                          <th>Status</th>
                        </tr>
                      </thead>

                      <tbody>
                        {bookings.map(b => (
                          <tr key={b.id}>
                            <td className="mono">{b.ticket_number}</td>
                            <td>
                              {b.ticket_title}
                              <small className="sub-cell">{b.priority}</small>
                            </td>
                            <td>{b.engineer_name}</td>
                            <td>{b.site_name}</td>
                            <td>{b.region}</td>
                            <td>{new Date(b.scheduled_start).toLocaleString()}</td>
                            <td>{new Date(b.scheduled_end).toLocaleString()}</td>
                            <td><Status value={b.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {bookings.length === 0 && (
                      <Empty text="No dispatch bookings have been scheduled yet." />
                    )}
                  </div>
                )}
              </section>
            </>
          )}

          {page === "Engineer jobs" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">FIELD SERVICE</p>
                  <h1>My jobs</h1>
                  <p className="muted">
                    Open service work for the engineer role.
                  </p>
                </div>
              </div>

              <section className="panel">
                <TicketTable tickets={tickets} onStatus={changeStatus} role={user.role} />
              </section>
            </>
          )}

          {page === "Maintenance" && (
            <>
              <div className="page-heading">
                <div>
                  <p className="eyebrow">PREVENTIVE SERVICE</p>
                  <h1>Maintenance overview</h1>
                  <p className="muted">
                    Seeded next-maintenance dates for installed analyzers.
                  </p>
                </div>
              </div>

              <section className="panel">
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Analyzer</th>
                        <th>Model</th>
                        <th>Site</th>
                        <th>Next maintenance</th>
                        <th>Status</th>
                      </tr>
                    </thead>

                    <tbody>
                      {analyzers
                        .slice()
                        .sort((a, b) => a.next_maintenance.localeCompare(b.next_maintenance))
                        .slice(0, 30)
                        .map(a => (
                          <tr key={a.id}>
                            <td>{a.serial_number}</td>
                            <td>{a.model}</td>
                            <td>{a.site}</td>
                            <td>{String(a.next_maintenance).slice(0, 10)}</td>
                            <td>
                              {new Date(a.next_maintenance) < new Date()
                                ? "Overdue"
                                : "Upcoming"}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {page === "Audit" && (
            <section className="panel">
              <div className="page-heading">
                <div>
                  <p className="eyebrow">SECURITY & COMPLIANCE</p>
                  <h1>Audit verification</h1>
                  <p className="muted">
                    Verify the integrity of recorded system audit events.
                  </p>
                </div>

                <button
                  className="secondary"
                  onClick={checkAuditLog}
                  disabled={auditLoading}
                >
                  {auditLoading ? "Verifying..." : "Check audit log"}
                </button>
              </div>

              {auditError && (
                <p className="error">{auditError}</p>
              )}

              {auditResult && (
                <>
                  <div className="stats-grid">
                    <Stat
                      title="Hash chain integrity"
                      value={auditResult.valid ? "Valid" : "Failed"}
                      icon={<ShieldCheck size={18} />}
                      tone={auditResult.valid ? "green" : "red"}
                    />

                    <Stat
                      title="Total audit entries"
                      value={auditResult.totalEntries}
                      icon={<ClipboardList size={18} />}
                      tone="blue"
                    />
                  </div>

                  <p className="muted">
                    {auditResult.message}
                  </p>

                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Action</th>
                          <th>Entity</th>
                          <th>Entity ID</th>
                          <th>Timestamp</th>
                          <th>Details</th>
                        </tr>
                      </thead>

                      <tbody>
                        {auditResult.entries.map(entry => (
                          <tr key={entry.id}>
                            <td>{entry.id}</td>
                            <td>{entry.action}</td>
                            <td>{entry.entity_type}</td>
                            <td>{entry.entity_id || "-"}</td>
                            <td>
                              {new Date(entry.created_at).toLocaleString()}
                            </td>
                            <td>
                              <code>
                                {JSON.stringify(entry.details)}
                              </code>
                            </td>
                          </tr>
                        ))}

                        {auditResult.entries.length === 0 && (
                          <tr>
                            <td colSpan={6}>No audit entries found.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}

function Stat({
  title, value, icon, tone
}: {
  title: string;
  value: number | string;
  icon: any;
  tone?: string;
}) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone || ""}`}>{icon}</div>
      <p>{title}</p>
      <strong>{value}</strong>
    </div>
  );
}

function Status({ value }: { value: string }) {
  return (
    <span className={`status ${value.toLowerCase().replace(/ /g, "-")}`}>
      {value}
    </span>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-card">
      <small>{label}</small>
      <strong>{value}</strong>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="empty">{text}</div>;
}

function TicketTable({
  tickets, onStatus, role
}: {
  tickets: Ticket[];
  onStatus: (t: Ticket, s: string) => void;
  role: string;
}) {
  const canUpdate = [
    "ENGINEER", "DISPATCHER", "SERVICE_MANAGER"
  ].includes(role);

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Ticket</th>
            <th>Issue</th>
            <th>Analyzer</th>
            <th>Site</th>
            <th>Priority</th>
            <th>Status</th>
            {canUpdate && <th>Update</th>}
          </tr>
        </thead>

        <tbody>
          {tickets.map(t => (
            <tr key={t.id}>
              <td className="mono">{t.ticket_number}</td>
              <td>
                {t.title}
                <small className="sub-cell">{t.source}</small>
              </td>
              <td>{t.serial_number}</td>
              <td>{t.site}</td>
              <td>
                <span className={`priority ${t.priority.toLowerCase()}`}>
                  {t.priority}
                </span>
              </td>
              <td><Status value={t.status} /></td>

              {canUpdate && (
                <td>
                  <select
                    value={t.status}
                    onChange={e => onStatus(t, e.target.value)}
                    aria-label={`Update ${t.ticket_number} status`}
                  >
                    <option>{t.status}</option>
                    {[
                      "New", "Assigned", "Travelling", "On site",
                      "Waiting for parts", "Resolved", "Closed"
                    ].filter(s => s !== t.status).map(s => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>

      {tickets.length === 0 && <Empty text="No tickets found." />}
    </div>
  );
}

function DateTimeField({
  label,
  value,
  onChange
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const parsed = value ? new Date(value) : null;

  const dateValue = parsed && !isNaN(parsed.getTime())
    ? `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`
    : "";

  const hourValue = parsed && !isNaN(parsed.getTime())
    ? String(parsed.getHours() % 12 || 12)
    : "10";

  const minuteValue = parsed && !isNaN(parsed.getTime())
    ? String(parsed.getMinutes()).padStart(2, "0")
    : "00";

  const periodValue = parsed && !isNaN(parsed.getTime())
    ? parsed.getHours() >= 12 ? "PM" : "AM"
    : "AM";

  function update(
    date: string,
    hour: string,
    minute: string,
    period: string
  ) {
    if (!date) {
      onChange("");
      return;
    }

    let hours = Number(hour) % 12;
    if (period === "PM") hours += 12;

    const localDate = new Date(
      `${date}T${String(hours).padStart(2, "0")}:${minute}:00`
    );

    if (!isNaN(localDate.getTime())) {
      onChange(
        `${date}T${String(hours).padStart(2, "0")}:${minute}:00`
      );
    }
  }

  return (
    <div className="form-stack">
      <label>{label} — Date</label>
      <input
        type="date"
        value={dateValue}
        onChange={e => update(
          e.target.value,
          hourValue,
          minuteValue,
          periodValue
        )}
        required
      />

      <label>{label} — Time</label>
      <div className="time-select-row">
        <label>
          Hour
          <select
            value={hourValue}
            onChange={e => update(
              dateValue,
              e.target.value,
              minuteValue,
              periodValue
            )}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map(h => (
              <option key={h} value={String(h)}>{h}</option>
            ))}
          </select>
        </label>

        <label>
          Minute
          <select
            value={minuteValue}
            onChange={e => update(
              dateValue,
              hourValue,
              e.target.value,
              periodValue
            )}
          >
            {Array.from({ length: 60 }, (_, i) =>
              String(i).padStart(2, "0")
            ).map(m => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </label>

        <label>
          AM / PM
          <select
            value={periodValue}
            onChange={e => update(
              dateValue,
              hourValue,
              minuteValue,
              e.target.value
            )}
          >
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        </label>
      </div>
    </div>
  );
}
