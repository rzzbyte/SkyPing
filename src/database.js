import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import initSqlJs from "sql.js";

const require = createRequire(import.meta.url);
const migrationsDirectory = path.resolve("migrations");
const migrationFiles = fs.readdirSync(migrationsDirectory)
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();

export async function openDatabase(databasePath) {
  const wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
  const SQL = await initSqlJs({ locateFile: () => wasmPath });
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });

  const db = fs.existsSync(databasePath)
    ? new SQL.Database(fs.readFileSync(databasePath))
    : new SQL.Database();

  db.run("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(query(db, "SELECT name FROM schema_migrations").map((row) => row.name));

  for (const name of migrationFiles) {
    if (applied.has(name)) continue;
    db.run("BEGIN");
    try {
      db.exec(fs.readFileSync(path.join(migrationsDirectory, name), "utf8"));
      run(db, "INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)", [name, new Date().toISOString()]);
      db.run("COMMIT");
    } catch (error) {
      db.run("ROLLBACK");
      throw error;
    }
  }

  const persist = () => {
    const temporary = databasePath + ".tmp";
    fs.writeFileSync(temporary, Buffer.from(db.export()));
    fs.renameSync(temporary, databasePath);
  };
  persist();

  return {
    getRoom(shareId) {
      return query(db, "SELECT * FROM rooms WHERE share_id = ?", [shareId])[0] || null;
    },
    getCachedTracking(providerFlightId) {
      const row = query(db, "SELECT * FROM tracking_cache WHERE provider_flight_id = ?", [providerFlightId])[0];
      return row ? { payload: JSON.parse(row.payload_json), fetchedAt: row.fetched_at, expiresAt: row.expires_at } : null;
    },
    saveTracking(providerFlightId, payload, fetchedAt, expiresAt) {
      run(db, `INSERT INTO tracking_cache (provider_flight_id, payload_json, fetched_at, expires_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(provider_flight_id) DO UPDATE SET
          payload_json = excluded.payload_json,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at`,
      [providerFlightId, JSON.stringify(payload), fetchedAt, expiresAt]);
      persist();
    },
    createRoom(room) {
      run(db, `INSERT INTO rooms (
        id, flight_number, flight_date, provider_flight_id, flight_snapshot, title,
        share_id, owner_token_hash, pickup_note, traveler_status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        room.id,
        room.flightNumber,
        room.flightDate,
        room.providerFlightId,
        JSON.stringify(room.flightSnapshot),
        room.title,
        room.shareId,
        room.ownerTokenHash,
        room.pickupNote,
        room.travelerStatus,
        room.createdAt,
        room.updatedAt
      ]);
      persist();
    },
    updateRoom(shareId, changes, updatedAt) {
      run(db, `UPDATE rooms
        SET title = ?, pickup_note = ?, traveler_status = ?, updated_at = ?
        WHERE share_id = ?`,
      [changes.title, changes.pickupNote, changes.travelerStatus, updatedAt, shareId]);
      persist();
      return this.getRoom(shareId);
    },
    deleteRoom(shareId) {
      const room = this.getRoom(shareId);
      if (!room) return false;
      run(db, "DELETE FROM rooms WHERE share_id = ?", [shareId]);
      persist();
      return true;
    },
    close() {
      persist();
      db.close();
    }
  };
}

export async function migrateDatabase(databasePath) {
  const database = await openDatabase(databasePath);
  database.close();
}

function query(db, sql, parameters = []) {
  const statement = db.prepare(sql);
  try {
    statement.bind(parameters);
    const rows = [];
    while (statement.step()) rows.push(statement.getAsObject());
    return rows;
  } finally {
    statement.free();
  }
}

function run(db, sql, parameters = []) {
  db.run(sql, parameters);
}
