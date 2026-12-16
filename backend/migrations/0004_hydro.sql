-- Jurnal kebun hidroponik: semai, pindah tanam, tambah nutrisi, ukur pH/TDS, panen, catatan.
CREATE TABLE hydro_journal (
    id         UUID PRIMARY KEY,
    garden_id  TEXT NOT NULL,
    ts         TIMESTAMPTZ NOT NULL DEFAULT now(),
    kind       TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    data       JSONB NOT NULL DEFAULT '{}',
    username   TEXT
);
CREATE INDEX hydro_journal_garden_ts ON hydro_journal(garden_id, ts DESC);
