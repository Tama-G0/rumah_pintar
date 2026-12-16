CREATE TABLE devices (
    id          UUID PRIMARY KEY,
    name        TEXT NOT NULL,
    kind        TEXT NOT NULL,              -- switch | dimmer | sensor
    driver      TEXT NOT NULL,              -- virtual | mqtt | http
    config      JSONB NOT NULL DEFAULT '{}',
    state       JSONB NOT NULL DEFAULT '{}',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE device_history (
    id          BIGSERIAL PRIMARY KEY,
    device_id   UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    value       JSONB NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX device_history_device_time ON device_history(device_id, recorded_at DESC);

CREATE TABLE dashboards (
    id          TEXT PRIMARY KEY,
    layout      JSONB NOT NULL DEFAULT '[]',
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO dashboards (id, layout) VALUES ('default', '[]');
