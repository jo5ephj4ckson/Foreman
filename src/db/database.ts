import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "@/db/migrations";

/**
 * A deliberately small database abstraction over `node:sqlite`.
 *
 * Everything the application does goes through these four operations, which
 * keeps the persistence driver replaceable (for example if a hosted database is
 * added later) and keeps SQL out of services in a single mappable shape.
 */

export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqlRunResult {
  changes: number;
}

export interface SqlStatement {
  all<T>(...params: SqlValue[]): T[];
  get<T>(...params: SqlValue[]): T | undefined;
  run(...params: SqlValue[]): SqlRunResult;
}

export interface ForemanDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqlStatement;
  transaction<T>(fn: () => T): T;
  close(): void;
  readonly filePath: string;
}

class NodeSqliteDatabase implements ForemanDatabase {
  private readonly db: DatabaseSync;
  private depth = 0;
  readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec("PRAGMA busy_timeout = 5000");
    if (filePath !== ":memory:") {
      this.db.exec("PRAGMA journal_mode = WAL");
      this.db.exec("PRAGMA synchronous = NORMAL");
    }
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  prepare(sql: string): SqlStatement {
    const statement = this.db.prepare(sql);
    return {
      all: <T>(...params: SqlValue[]): T[] =>
        statement.all(...(params as never[])) as unknown as T[],
      get: <T>(...params: SqlValue[]): T | undefined =>
        statement.get(...(params as never[])) as unknown as T | undefined,
      run: (...params: SqlValue[]): SqlRunResult => {
        const result = statement.run(...(params as never[]));
        return { changes: Number(result.changes) };
      },
    };
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      const savepoint = `foreman_sp_${this.depth}`;
      this.db.exec(`SAVEPOINT ${savepoint}`);
      this.depth += 1;
      try {
        const result = fn();
        this.depth -= 1;
        this.db.exec(`RELEASE ${savepoint}`);
        return result;
      } catch (error) {
        this.depth -= 1;
        this.db.exec(`ROLLBACK TO ${savepoint}`);
        this.db.exec(`RELEASE ${savepoint}`);
        throw error;
      }
    }

    this.db.exec("BEGIN IMMEDIATE");
    this.depth = 1;
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  close(): void {
    this.db.close();
  }
}

export function resolveDatabasePath(input?: string): string {
  const raw = input ?? process.env.FOREMAN_DB_PATH ?? "./data/foreman.db";
  if (raw === ":memory:") return raw;
  return isAbsolute(raw) ? raw : resolve(/* turbopackIgnore: true */ process.cwd(), raw);
}

export function openDatabase(input?: string): ForemanDatabase {
  const filePath = resolveDatabasePath(input);
  if (filePath !== ":memory:") {
    mkdirSync(dirname(filePath), { recursive: true });
  }
  return new NodeSqliteDatabase(filePath);
}

/**
 * Apply pending migrations in order. Safe to run on every process start.
 * Returns the ids that were applied by this call.
 */
export function migrateDatabase(db: ForemanDatabase, now: () => string = () => new Date().toISOString()): number[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare("SELECT id FROM schema_migrations").all<{ id: number }>();
  const applied = new Set(appliedRows.map((row) => Number(row.id)));
  const newlyApplied: number[] = [];

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    db.transaction(() => {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)").run(
        migration.id,
        migration.name,
        now(),
      );
    });
    newlyApplied.push(migration.id);
  }

  return newlyApplied;
}

export function schemaVersion(db: ForemanDatabase): number {
  const row = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get<{ name: string }>();
  if (!row) return 0;
  const latest = db
    .prepare("SELECT MAX(id) AS id FROM schema_migrations")
    .get<{ id: number | null }>();
  return Number(latest?.id ?? 0);
}
