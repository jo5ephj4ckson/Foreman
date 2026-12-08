import type { ForemanDatabase } from "@/db/database";
import { newId } from "@/domain/id";
import type { ActivityEvent, Actor, Issue, Project } from "@/domain/types";
import { AuthorizationError, NotFoundError, ValidationError } from "@/domain/errors";
import { toActivity, toIssue, toProject, type ActivityRow, type IssueRow, type ProjectRow } from "@/db/mappers";

/** Shared dependencies and small validation helpers for all services. */

export interface ServiceContext {
  db: ForemanDatabase;
  now(): string;
}

export function createContext(db: ForemanDatabase, clock: () => Date): ServiceContext {
  // Evidence ordering contract: every service write gets a strictly increasing
  // timestamp, even when the injected clock has millisecond resolution or stands
  // still. Without this, two records written in the same millisecond could make
  // an older verification look fresh or hide a later failed check behind a
  // passing one. A single local process owns this database in the MVP.
  let lastMs = 0;
  return {
    db,
    now: () => {
      const ms = Math.max(clock().getTime(), lastMs + 1);
      lastMs = ms;
      return new Date(ms).toISOString();
    },
  };
}

export interface ActivityInput {
  projectId: string;
  issueId?: string | null;
  actor: Actor;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  metadata?: Record<string, unknown> | null;
}

/** Append-only audit event. There is intentionally no update or delete path. */
export function recordActivity(ctx: ServiceContext, input: ActivityInput): ActivityEvent {
  const id = newId();
  const createdAt = ctx.now();
  const beforeJson = input.before === undefined ? null : JSON.stringify(input.before);
  const afterJson = input.after === undefined ? null : JSON.stringify(input.after);
  const metadataJson = input.metadata ? JSON.stringify(input.metadata) : null;

  ctx.db
    .prepare(
      `INSERT INTO activity_events (
        id, project_id, issue_id, actor_type, actor_id, action, summary,
        entity_type, entity_id, before_json, after_json, metadata, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.projectId,
      input.issueId ?? null,
      input.actor.type,
      input.actor.id,
      input.action,
      input.summary,
      input.entityType,
      input.entityId,
      beforeJson,
      afterJson,
      metadataJson,
      createdAt,
    );

  return {
    id,
    projectId: input.projectId,
    issueId: input.issueId ?? null,
    actorType: input.actor.type,
    actorId: input.actor.id,
    action: input.action,
    summary: input.summary,
    entityType: input.entityType,
    entityId: input.entityId,
    before: input.before ?? null,
    after: input.after ?? null,
    metadata: input.metadata ?? null,
    createdAt,
  };
}

export function getActivity(ctx: ServiceContext, id: string): ActivityEvent | null {
  const row = ctx.db.prepare("SELECT * FROM activity_events WHERE id = ?").get<ActivityRow>(id);
  return row ? toActivity(row) : null;
}

/* --------------------------------------------------------------- validation */

export function requireText(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): string {
  const { min = 1, max = 20000 } = options;
  if (typeof value !== "string") {
    throw new ValidationError(`${field} is required.`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    throw new ValidationError(`${field} must be at least ${min} characters.`);
  }
  if (trimmed.length > max) {
    throw new ValidationError(`${field} must be at most ${max} characters.`);
  }
  return trimmed;
}

/** Validates without trimming, for verbatim human wording. */
export function requireVerbatimText(
  value: unknown,
  field: string,
  options: { min?: number; max?: number } = {},
): string {
  const { min = 1, max = 20000 } = options;
  if (typeof value !== "string") throw new ValidationError(`${field} is required.`);
  if (value.trim().length < min) {
    throw new ValidationError(`${field} must be at least ${min} characters.`);
  }
  if (value.length > max) {
    throw new ValidationError(`${field} must be at most ${max} characters.`);
  }
  return value;
}

export function optionalText(value: unknown, field: string, max = 20000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ValidationError(`${field} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max) throw new ValidationError(`${field} must be at most ${max} characters.`);
  return trimmed;
}

export function requireEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}

export function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | null {
  if (value === undefined || value === null || value === "") return null;
  return requireEnum(value, allowed, field);
}

export function enumList<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  const invalid = list.filter((entry) => typeof entry !== "string" || !allowed.includes(entry as T));
  if (invalid.length > 0) {
    throw new ValidationError(`${field} contains invalid values: ${invalid.join(", ")}.`);
  }
  return [...new Set(list as T[])];
}

export function stringList(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : String(value).split(",");
  return [...new Set(list.map((entry) => String(entry).trim()).filter((entry) => entry.length > 0))];
}

export function limitOf(value: number | undefined, fallback = 100, max = 500): number {
  if (!value || Number.isNaN(value)) return fallback;
  return Math.max(1, Math.min(Math.trunc(value), max));
}

export function requireHuman(actor: Actor, action: string): void {
  if (actor.type !== "human") {
    throw new AuthorizationError(`${action} requires a human actor. An agent cannot perform this action.`, {
      actorType: actor.type,
      action,
    });
  }
}

/* --------------------------------------------------------------- lookups */

export function requireProject(ctx: ServiceContext, projectId: string): Project {
  const row = ctx.db.prepare("SELECT * FROM projects WHERE id = ?").get<ProjectRow>(projectId);
  if (!row) throw new NotFoundError(`Project ${projectId} was not found.`);
  return toProject(row);
}

export function findIssue(ctx: ServiceContext, issueId: string): Issue | null {
  const row = ctx.db.prepare("SELECT * FROM issues WHERE id = ?").get<IssueRow>(issueId);
  return row ? toIssue(row) : null;
}

export function requireIssue(ctx: ServiceContext, issueId: string): Issue {
  const issue = findIssue(ctx, issueId);
  if (!issue) throw new NotFoundError(`Issue ${issueId} was not found.`);
  return issue;
}

export function requireIssueInProject(ctx: ServiceContext, projectId: string, issueId: string): Issue {
  const issue = requireIssue(ctx, issueId);
  if (issue.projectId !== projectId) {
    throw new NotFoundError(`Issue ${issueId} does not belong to project ${projectId}.`);
  }
  return issue;
}

/** Ensures a record belongs to the expected project; prevents cross-project links. */
export function assertSameProject<T extends { projectId: string }>(
  record: T | null,
  projectId: string,
  label: string,
): T {
  if (!record) throw new NotFoundError(`${label} was not found.`);
  if (record.projectId !== projectId) {
    throw new NotFoundError(`${label} does not belong to this project.`);
  }
  return record;
}
