import { newId } from "@/domain/id";
import {
  CONTRADICTION_KINDS,
  CONTRADICTION_STATUSES,
  SYSTEM_ACTOR,
  type Actor,
  type ContradictionFlag,
  type ContradictionKind,
  type ContradictionStatus,
} from "@/domain/types";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { toFlag, type FlagRow } from "@/db/mappers";
import {
  limitOf,
  optionalText,
  recordActivity,
  requireEnum,
  requireHuman,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";

export interface FlagInput {
  projectId: string;
  issueId?: string | null;
  kind: ContradictionKind;
  severity: "blocking" | "advisory";
  summary: string;
  detail?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
}

/**
 * Records a contradiction flag raised by the system. Duplicate open flags for
 * the same source record are suppressed so repeated checks do not spam history.
 */
export function createSystemFlag(ctx: ServiceContext, input: FlagInput): ContradictionFlag | null {
  const duplicate = ctx.db
    .prepare(
      `SELECT id FROM contradiction_flags
       WHERE project_id = ? AND kind = ? AND status = 'open'
         AND IFNULL(related_type, '') = IFNULL(?, '')
         AND IFNULL(related_id, '') = IFNULL(?, '')`,
    )
    .get<{ id: string }>(input.projectId, input.kind, input.relatedType ?? null, input.relatedId ?? null);
  if (duplicate) return null;

  const id = newId();
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO contradiction_flags (
        id, project_id, issue_id, kind, severity, summary, detail, detected_by,
        related_type, related_id, status, resolved_by_type, resolved_by_id,
        resolution_note, created_at, resolved_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'system', ?, ?, 'open', NULL, NULL, NULL, ?, NULL)`,
    )
    .run(
      id,
      input.projectId,
      input.issueId ?? null,
      input.kind,
      input.severity,
      input.summary,
      input.detail ?? null,
      input.relatedType ?? null,
      input.relatedId ?? null,
      now,
    );

  recordActivity(ctx, {
    projectId: input.projectId,
    issueId: input.issueId ?? null,
    actor: SYSTEM_ACTOR,
    action: "contradiction.flagged",
    summary: `System flag (${input.severity}, ${input.kind}): ${input.summary}`,
    entityType: "contradiction_flag",
    entityId: id,
    after: { kind: input.kind, severity: input.severity, summary: input.summary },
    metadata: { relatedType: input.relatedType ?? null, relatedId: input.relatedId ?? null },
  });

  return getFlag(ctx, id);
}

export function getFlag(ctx: ServiceContext, flagId: string): ContradictionFlag {
  const row = ctx.db.prepare("SELECT * FROM contradiction_flags WHERE id = ?").get<FlagRow>(flagId);
  if (!row) throw new NotFoundError(`Contradiction flag ${flagId} was not found.`);
  return toFlag(row);
}

export class ContradictionsService {
  constructor(private readonly ctx: ServiceContext) {}

  /** A human can raise a contradiction that the automatic checks cannot see. */
  flag(actor: Actor, input: FlagInput): ContradictionFlag {
    requireHuman(actor, "Raising a contradiction flag");
    requireProject(this.ctx, input.projectId);
    const kind = requireEnum(input.kind, CONTRADICTION_KINDS, "Contradiction kind");
    const summary = requireText(input.summary, "Flag summary", { min: 5, max: 500 });
    const detail = optionalText(input.detail, "Flag detail", 5000);

    if (input.issueId) {
      const issue = this.ctx.db
        .prepare("SELECT project_id FROM issues WHERE id = ?")
        .get<{ project_id: string }>(input.issueId);
      if (!issue) throw new NotFoundError("Issue not found.");
      if (issue.project_id !== input.projectId) throw new NotFoundError("Issue is from another project.");
    }

    const id = newId();
    const now = this.ctx.now();
    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO contradiction_flags (
            id, project_id, issue_id, kind, severity, summary, detail, detected_by,
            related_type, related_id, status, resolved_by_type, resolved_by_id,
            resolution_note, created_at, resolved_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'human', ?, ?, 'open', NULL, NULL, NULL, ?, NULL)`,
        )
        .run(
          id,
          input.projectId,
          input.issueId ?? null,
          kind,
          input.severity,
          summary,
          detail,
          input.relatedType ?? null,
          input.relatedId ?? null,
          now,
        );
      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "contradiction.flagged",
        summary: `Human flag (${input.severity}, ${kind}): ${summary}`,
        entityType: "contradiction_flag",
        entityId: id,
        after: { kind, severity: input.severity, summary, detail },
      });
      return getFlag(this.ctx, id);
    });
  }

  resolve(
    actor: Actor,
    flagId: string,
    input: { status: "acknowledged" | "dismissed" | "resolved"; note?: string | null },
  ): ContradictionFlag {
    requireHuman(actor, "Resolving a contradiction flag");
    const flag = getFlag(this.ctx, flagId);
    if (flag.status !== "open") {
      throw new ConflictError(`Flag is already ${flag.status}.`);
    }
    const status: ContradictionStatus = requireEnum(
      input.status,
      CONTRADICTION_STATUSES.filter((candidate) => candidate !== "open") as Array<
        Exclude<ContradictionStatus, "open">
      >,
      "Flag status",
    );
    const note = input.note ? requireText(input.note, "Resolution note", { min: 5, max: 2000 }) : null;
    if (flag.severity === "blocking" && !note) {
      throw new ValidationError("Resolving a blocking flag requires a note explaining the decision.");
    }
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `UPDATE contradiction_flags SET status = ?, resolved_by_type = ?, resolved_by_id = ?,
           resolution_note = ?, resolved_at = ? WHERE id = ?`,
        )
        .run(status, actor.type, actor.id, note, now, flagId);

      recordActivity(this.ctx, {
        projectId: flag.projectId,
        issueId: flag.issueId,
        actor,
        action: "contradiction.resolved",
        summary: `Flag ${status}: ${flag.summary}`,
        entityType: "contradiction_flag",
        entityId: flag.id,
        before: { status: flag.status },
        after: { status },
        metadata: { note, severity: flag.severity },
      });

      return getFlag(this.ctx, flagId);
    });
  }

  list(
    filters: {
      projectId?: string;
      issueId?: string;
      statuses?: ContradictionStatus[];
      limit?: number;
    } = {},
  ): ContradictionFlag[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filters.projectId) {
      clauses.push("project_id = ?");
      params.push(filters.projectId);
    }
    if (filters.issueId) {
      clauses.push("issue_id = ?");
      params.push(filters.issueId);
    }
    if (filters.statuses && filters.statuses.length > 0) {
      clauses.push(`status IN (${filters.statuses.map(() => "?").join(", ")})`);
      params.push(...filters.statuses);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limitOf(filters.limit, 200, 1000));
    return this.ctx.db
      .prepare(
        `SELECT * FROM contradiction_flags ${where} ORDER BY
         CASE severity WHEN 'blocking' THEN 0 ELSE 1 END, created_at DESC LIMIT ?`,
      )
      .all<FlagRow>(...params)
      .map(toFlag);
  }

  openBlocking(issueId: string): ContradictionFlag[] {
    return this.list({ issueId, statuses: ["open"] }).filter((flag) => flag.severity === "blocking");
  }
}
