import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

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

type SyncEvent = {
  eventId: string;
  ticketId: string;
  type: "STATUS_UPDATE" | "COMMENT";
  baseVersion: number;
  clientSequence: number;
  payload: { status: string } | { comment: string };
  state?: "pending" | "conflict";
  message?: string;
};

type SyncResult = {
  eventId: string;
  status: string;
  message?: string;
  ticket?: Partial<Ticket>;
};

const DB_NAME = "labcare-engineer";
const DB_VERSION = 1;

function openDatabase(userId: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`${DB_NAME}-${userId}`, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains("cache")) {
        db.createObjectStore("cache", { keyPath: "key" });
      }

      if (!db.objectStoreNames.contains("queue")) {
        db.createObjectStore("queue", { keyPath: "eventId" });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readCache(userId: number): Promise<Ticket[]> {
  const db = await openDatabase(userId);

  return new Promise((resolve, reject) => {
    const request = db.transaction("cache", "readonly")
      .objectStore("cache")
      .get("engineer-tickets");

    request.onsuccess = () => {
      resolve(request.result?.tickets || []);
      db.close();
    };

    request.onerror = () => {
      reject(request.error);
      db.close();
    };
  });
}

async function saveCache(tickets: Ticket[], userId: number) {
  const db = await openDatabase(userId);

  return new Promise<void>((resolve, reject) => {
    const request = db.transaction("cache", "readwrite")
      .objectStore("cache")
      .put({ key: "engineer-tickets", tickets });

    request.onsuccess = () => {
      resolve();
      db.close();
    };

    request.onerror = () => {
      reject(request.error);
      db.close();
    };
  });
}

async function readQueue(userId: number): Promise<SyncEvent[]> {
  const db = await openDatabase(userId);

  return new Promise((resolve, reject) => {
    const request = db.transaction("queue", "readonly")
      .objectStore("queue")
      .getAll();

    request.onsuccess = () => {
      resolve(
        (request.result as SyncEvent[]).sort(
          (a, b) => a.clientSequence - b.clientSequence
        )
      );
      db.close();
    };

    request.onerror = () => {
      reject(request.error);
      db.close();
    };
  });
}

async function saveEvent(event: SyncEvent, userId: number) {
  const db = await openDatabase(userId);

  return new Promise<void>((resolve, reject) => {
    const request = db.transaction("queue", "readwrite")
      .objectStore("queue")
      .put(event);

    request.onsuccess = () => {
      resolve();
      db.close();
    };

    request.onerror = () => {
      reject(request.error);
      db.close();
    };
  });
}

async function deleteEvent(eventId: string, userId: number) {
  const db = await openDatabase(userId);

  return new Promise<void>((resolve, reject) => {
    const request = db.transaction("queue", "readwrite")
      .objectStore("queue")
      .delete(eventId);

    request.onsuccess = () => {
      resolve();
      db.close();
    };

    request.onerror = () => {
      reject(request.error);
      db.close();
    };
  });
}

export default function EngineerOfflineJobs({
  userId
}: {
  userId: number;
}) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [queue, setQueue] = useState<SyncEvent[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const syncing = useRef(false);

  const refreshQueue = useCallback(async () => {
    setQueue(await readQueue(userId));
  }, [userId]);

  const syncPending = useCallback(async () => {
    if (!navigator.onLine || syncing.current) return;

    syncing.current = true;

    try {
      const pending = (await readQueue(userId)).filter(
        event => event.state !== "conflict"
      );

      if (pending.length === 0) return;

      const response = await api.post("/engineer/sync", {
        events: pending.map(
          ({ state, message: eventMessage, ...event }) => event
        )
      });

      const results: SyncResult[] = response.data.results || [];

      const acceptedTickets = new Map<string, Partial<Ticket>>();

      for (const result of results) {
        if (result.status === "ACCEPTED") {
          if (result.ticket) {
            acceptedTickets.set(result.ticket.id!, result.ticket);
          }

          await deleteEvent(result.eventId, userId);
        } else {
          const event = pending.find(
            item => item.eventId === result.eventId
          );

          if (event) {
            await saveEvent({
              ...event,
              state: "conflict",
              message: result.message ||
                `Sync ${result.status.toLowerCase()}. Review this event.`
            }, userId);
          }
        }
      }

      const updatedTickets = await readCache(userId);

      const mergedTickets = updatedTickets.map(ticket => {
        const serverTicket = acceptedTickets.get(ticket.id);

        return serverTicket
          ? { ...ticket, ...serverTicket }
          : ticket;
      });

      await saveCache(mergedTickets, userId);
      setTickets(mergedTickets);

      await refreshQueue();

      setMessage("Sync attempt completed. Review any conflicts below.");
    } catch {
      setMessage(
        "Sync could not complete. Your pending changes remain saved locally."
      );
    } finally {
      syncing.current = false;
      await refreshQueue();
    }
  }, [refreshQueue, userId]);

  useEffect(() => {
    let active = true;

    async function initialise() {
      try {
        const cached = await readCache(userId);

        if (active && cached.length > 0) {
          setTickets(cached);
        }

        await refreshQueue();

        if (navigator.onLine) {
          const response = await api.get("/tickets");

          if (active) {
            setTickets(response.data);
            await saveCache(response.data, userId);
          }
        }
      } catch {
        if (active) {
          setMessage(
            "Showing saved jobs. Connect to the internet to refresh or sync."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    const handleOnline = () => {
      setOnline(true);
      void syncPending();
    };

    const handleOffline = () => {
      setOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    void initialise();

    return () => {
      active = false;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshQueue, syncPending, userId]);

  async function enqueue(
    ticket: Ticket,
    type: SyncEvent["type"],
    payload: SyncEvent["payload"]
  ) {
    const existing = await readQueue(userId);

    const nextSequence = existing.reduce(
      (max, event) => Math.max(max, event.clientSequence),
      0
    ) + 1;

    const previousEvents = existing.filter(
      event => event.ticketId === ticket.id &&
        event.state !== "conflict"
    );

    const previousStatusUpdates = previousEvents.filter(
      event => event.type === "STATUS_UPDATE"
    );

    const baseVersion = ticket.version +
      (type === "STATUS_UPDATE" ? previousStatusUpdates.length : 0);

    const event: SyncEvent = {
      eventId: crypto.randomUUID(),
      ticketId: ticket.id,
      type,
      baseVersion,
      clientSequence: nextSequence,
      payload
    };

    await saveEvent(event, userId);
    await refreshQueue();

    if (navigator.onLine) {
      void syncPending();
    }
  }

  async function updateStatus(ticket: Ticket, status: string) {
    if (ticket.status === status) return;

    const updated: Ticket = {
      ...ticket,
      status,
      version: ticket.version + 1
    };

    setTickets(current => {
      const next = current.map(item =>
        item.id === ticket.id ? updated : item
      );

      void saveCache(next, userId);
      return next;
    });

    await enqueue(ticket, "STATUS_UPDATE", { status });

    setMessage(
      `Status change saved locally for ${ticket.ticket_number}.`
    );
  }

  async function addComment(ticket: Ticket, comment: string) {
    if (!comment.trim()) return;

    await enqueue(ticket, "COMMENT", {
      comment: comment.trim()
    });

    setMessage(`Note saved locally for ${ticket.ticket_number}.`);
  }

  if (loading) {
    return <p>Loading engineer jobs...</p>;
  }

  return (
    <section className="panel">
      <div className="page-heading">
        <div>
          <h2>My offline jobs</h2>
          <p className="muted">
            Cached jobs and changes waiting to sync.
          </p>
        </div>

        <strong role="status">
          {online ? "Online" : "Offline"}
        </strong>
      </div>

      <p role="status">
        Pending changes:{" "}
        {queue.filter(event => event.state !== "conflict").length}
        {" · "}
        Conflicts:{" "}
        {queue.filter(event => event.state === "conflict").length}
      </p>

      {message && <p role="status">{message}</p>}

      {online && queue.some(event => event.state !== "conflict") && (
        <button
          type="button"
          onClick={() => void syncPending()}
        >
          Sync pending changes
        </button>
      )}

      {tickets.length === 0 && (
        <p>No cached engineer jobs available.</p>
      )}

      {tickets.map(ticket => (
        <article key={ticket.id} className="panel">
          <h3>{ticket.ticket_number}</h3>

          <p>{ticket.title}</p>

          <p>
            {ticket.serial_number} · {ticket.site}
          </p>

          <p>
            Status: <strong>{ticket.status}</strong>
            {" · "}Version: {ticket.version}
          </p>

          <label>
            Update status

            <select
              value={ticket.status}
              onChange={event =>
                void updateStatus(ticket, event.target.value)
              }
            >
              {[
                "New",
                "Assigned",
                "Travelling",
                "On site",
                "Waiting for parts",
                "Resolved",
                "Closed"
              ].map(status => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>

          <form
            onSubmit={event => {
              event.preventDefault();

              const form = event.currentTarget;
              const input = form.elements.namedItem(
                "comment"
              ) as HTMLTextAreaElement;

              void addComment(ticket, input.value).then(() => {
                form.reset();
              });
            }}
          >
            <label>
              Service note

              <textarea
                name="comment"
                maxLength={2000}
                required
              />
            </label>

            <button type="submit">
              Save note
            </button>
          </form>

          {queue.filter(event =>
            event.ticketId === ticket.id &&
            event.state === "conflict"
          ).map(event => (
            <p role="alert" key={event.eventId}>
              Conflict: {event.message}
            </p>
          ))}
        </article>
      ))}
    </section>
  );
}
