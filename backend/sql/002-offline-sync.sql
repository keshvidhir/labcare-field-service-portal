CREATE TABLE IF NOT EXISTS offline_sync_events (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    event_id UUID NOT NULL,
    ticket_id UUID NOT NULL REFERENCES tickets(id),
    event_type TEXT NOT NULL
        CHECK (event_type IN ('STATUS_UPDATE', 'COMMENT')),
    base_version INTEGER NOT NULL CHECK (base_version > 0),
    client_sequence BIGINT NOT NULL CHECK (client_sequence > 0),
    payload JSONB NOT NULL,
    result TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (result IN ('PENDING', 'ACCEPTED', 'CONFLICT', 'REJECTED')),
    response JSONB,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMPTZ,
    CONSTRAINT uq_offline_sync_user_event UNIQUE (user_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_offline_sync_ticket
    ON offline_sync_events(ticket_id);

CREATE INDEX IF NOT EXISTS idx_offline_sync_pending
    ON offline_sync_events(user_id, result);
