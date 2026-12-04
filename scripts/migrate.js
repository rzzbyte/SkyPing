import { config } from "../src/config.js";
import { migrateDatabase } from "../src/database.js";

await migrateDatabase(config.databasePath);
console.log(`Database migrations applied: ${config.databasePath}`);
