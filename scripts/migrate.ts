/**
 * Applies pending schema migrations to the local SQLite database.
 * Safe to run repeatedly. Prints exactly which migrations were applied.
 */
import { existsSync } from "node:fs";
import { migrateDatabase, openDatabase, resolveDatabasePath, schemaVersion } from "../src/db/database";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}

const path = resolveDatabasePath();
const db = openDatabase();
try {
  const applied = migrateDatabase(db);
  console.log(`Database: ${path}`);
  if (applied.length === 0) {
    console.log("No pending migrations.");
  } else {
    console.log(`Applied migrations: ${applied.join(", ")}`);
  }
  console.log(`Schema version: ${schemaVersion(db)}`);
} finally {
  db.close();
}
