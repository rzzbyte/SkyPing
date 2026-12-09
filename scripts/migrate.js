import { config } from "../src/config.js";
import { migrateDatabase } from "../src/database.js";

// Prepare the configured SQLite file and apply any missing table definitions.
await migrateDatabase(config.databasePath);
console.log(`Database migrations applied: ${config.databasePath}`);
