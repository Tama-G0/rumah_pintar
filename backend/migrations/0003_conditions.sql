-- Kondisi tambahan untuk otomasi (rentang jam, mode rumah, status perangkat)
ALTER TABLE automations ADD COLUMN conditions JSONB NOT NULL DEFAULT '[]';
