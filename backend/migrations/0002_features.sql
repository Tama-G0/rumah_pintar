-- Akun dan sesi login
CREATE TABLE users (
    id            UUID PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
    token       TEXT PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at  TIMESTAMPTZ NOT NULL
);

-- Beberapa halaman dashboard
ALTER TABLE dashboards ADD COLUMN name TEXT NOT NULL DEFAULT 'Beranda';
ALTER TABLE dashboards ADD COLUMN icon TEXT NOT NULL DEFAULT 'home';
ALTER TABLE dashboards ADD COLUMN position INT NOT NULL DEFAULT 0;

-- Otomasi: trigger -> actions
CREATE TABLE automations (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL,
    enabled    BOOLEAN NOT NULL DEFAULT true,
    trigger    JSONB NOT NULL,
    actions    JSONB NOT NULL DEFAULT '[]',
    last_run   TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Scene: kumpulan aksi yang dijalankan sekali ketuk
CREATE TABLE scenes (
    id         UUID PRIMARY KEY,
    name       TEXT NOT NULL,
    icon       TEXT NOT NULL DEFAULT 'home',
    color      TEXT NOT NULL DEFAULT 'blue',
    actions    JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Log kejadian
CREATE TABLE event_log (
    id        BIGSERIAL PRIMARY KEY,
    ts        TIMESTAMPTZ NOT NULL DEFAULT now(),
    kind      TEXT NOT NULL,
    message   TEXT NOT NULL,
    username  TEXT,
    device_id UUID
);
CREATE INDEX event_log_ts ON event_log(ts DESC);

-- Pengaturan (Telegram, tarif listrik, dll)
CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value JSONB NOT NULL
);
