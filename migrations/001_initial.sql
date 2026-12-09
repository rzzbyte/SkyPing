-- One row per pickup plan. The share ID opens the public page and the owner hash verifies edits.
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  flight_number TEXT NOT NULL,
  flight_date TEXT NOT NULL,
  provider_flight_id TEXT NOT NULL,
  flight_snapshot TEXT NOT NULL,
  title TEXT NOT NULL,
  share_id TEXT NOT NULL UNIQUE,
  owner_token_hash TEXT NOT NULL,
  pickup_note TEXT NOT NULL DEFAULT '',
  traveler_status TEXT NOT NULL DEFAULT 'Traveling'
    CHECK (traveler_status IN ('Traveling', 'Waiting for pickup', 'Ready for pickup')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX rooms_share_id_idx ON rooms (share_id);
CREATE INDEX rooms_provider_flight_idx ON rooms (provider_flight_id);

-- One saved report per provider flight ID. Rooms tracking the same flight can reuse it.
CREATE TABLE tracking_cache (
  provider_flight_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
