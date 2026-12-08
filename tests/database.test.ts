import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createForeman, type Foreman } from "@/services";
import { OWNER, makeProject } from "./support/fixtures";

const created: Foreman[] = [];
const files: string[] = [];

function tempPath(): string {
  const path = resolve(process.cwd(), "data", `test-${randomUUID()}.db`);
  files.push(path);
  return path;
}

afterEach(() => {
  while (created.length > 0) created.pop()?.close();
  while (files.length > 0) {
    const file = files.pop()!;
    rmSync(file, { force: true });
    rmSync(`${file}-wal`, { force: true });
    rmSync(`${file}-shm`, { force: true });
  }
});

describe("persistence", () => {
  it("creates a real SQLite file and applies migrations exactly once", () => {
    const path = tempPath();
    const first = createForeman({ databasePath: path });
    created.push(first);
    expect(first.databasePath).toBe(path);
    expect(first.appliedMigrations).toEqual([1, 2, 3]);
    expect(first.schemaVersion).toBe(3);
    const project = makeProject(first);

    const second = createForeman({ databasePath: path });
    created.push(second);
    expect(second.appliedMigrations).toEqual([]);
    expect(second.schemaVersion).toBe(3);
    expect(second.projects.get(project.id).name).toBe("Tidefall");
  });

  it("rolls back a failed transaction completely", () => {
    const foreman = createForeman({ databasePath: ":memory:" });
    created.push(foreman);

    expect(() =>
      foreman.db.transaction(() => {
        foreman.projects.create(OWNER, {
          name: "Rolled Back",
          mission: "This project must not survive the failed transaction.",
        });
        throw new Error("rollback");
      }),
    ).toThrow("rollback");

    expect(foreman.projects.list()).toHaveLength(0);
  });

  it("rejects edits or deletes of a task package snapshot", () => {
    const foreman = createForeman({ databasePath: ":memory:" });
    created.push(foreman);

    const packageId = randomUUID();
    foreman.db
      .prepare(
        `INSERT INTO task_packages (
          id, project_id, issue_id, agent_run_id, purpose, instructions, sections,
          rendered_text, token_estimate, item_count, authorization_id, excluded, created_at
        ) VALUES (?, ?, ?, NULL, ?, ?, '[]', ?, 10, 1, NULL, '[]', ?)`,
      )
      .run(
        packageId,
        randomUUID(),
        randomUUID(),
        "test",
        "instructions",
        "context",
        new Date().toISOString(),
      );

    expect(() =>
      foreman.db
        .prepare("UPDATE task_packages SET instructions = ? WHERE id = ?")
        .run("rewritten", packageId),
    ).toThrow(/immutable/i);
    expect(() =>
      foreman.db.prepare("DELETE FROM task_packages WHERE id = ?").run(packageId),
    ).toThrow(/immutable/i);
  });

  it("enforces foreign keys for project-owned records", () => {
    const foreman = createForeman({ databasePath: ":memory:" });
    created.push(foreman);

    expect(() =>
      foreman.db
        .prepare(
          "INSERT INTO project_constraints (id, project_id, statement, category, status, source, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(randomUUID(), "missing-project", "Orphan constraint", "non_negotiable", "active", "human", "owner", new Date().toISOString()),
    ).toThrow(/FOREIGN KEY/i);
  });
});
