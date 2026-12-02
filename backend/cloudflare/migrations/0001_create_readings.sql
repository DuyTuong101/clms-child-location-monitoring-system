CREATE TABLE IF NOT EXISTS readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  thing_id TEXT NOT NULL,
  variable_id TEXT,
  name TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  UNIQUE (event_id, name)
);

CREATE INDEX IF NOT EXISTS readings_device_updated_at
  ON readings (device_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS readings_thing_updated_at
  ON readings (thing_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS readings_name_updated_at
  ON readings (name, updated_at DESC);
