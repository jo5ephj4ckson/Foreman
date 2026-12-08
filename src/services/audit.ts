import type { ActorType, ActivityEvent } from "@/domain/types";
import { toActivity, type ActivityRow } from "@/db/mappers";
import { limitOf, type ServiceContext } from "@/services/context";

export interface AuditFilters {
  projectId?: string;
  issueId?: string;
  actions?: string[];
  actorTypes?: ActorType[];
  /** ISO timestamp cursor: return events strictly older than this. */
  before?: string;
  limit?: number;
}

/**
 * Read-only access to the append-only activity log. There is deliberately no
 * mutation method: history is corrected by appending, never by editing.
 */
export class AuditService {
  constructor(private readonly ctx: ServiceContext) {}

  list(filters: AuditFilters = {}): ActivityEvent[] {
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
    if (filters.actions && filters.actions.length > 0) {
      clauses.push(`action IN (${filters.actions.map(() => "?").join(", ")})`);
      params.push(...filters.actions);
    }
    if (filters.actorTypes && filters.actorTypes.length > 0) {
      clauses.push(`actor_type IN (${filters.actorTypes.map(() => "?").join(", ")})`);
      params.push(...filters.actorTypes);
    }
    if (filters.before) {
      clauses.push("created_at < ?");
      params.push(filters.before);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limitOf(filters.limit, 100, 500));
    return this.ctx.db
      .prepare(`SELECT * FROM activity_events ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all<ActivityRow>(...params)
      .map(toActivity);
  }

  forEntity(entityType: string, entityId: string, limit = 50): ActivityEvent[] {
    return this.ctx.db
      .prepare(
        "SELECT * FROM activity_events WHERE entity_type = ? AND entity_id = ? ORDER BY created_at ASC LIMIT ?",
      )
      .all<ActivityRow>(entityType, entityId, limitOf(limit, 50, 200))
      .map(toActivity);
  }

  distinctActions(projectId?: string): string[] {
    const rows = projectId
      ? this.ctx.db
          .prepare("SELECT DISTINCT action FROM activity_events WHERE project_id = ? ORDER BY action")
          .all<{ action: string }>(projectId)
      : this.ctx.db.prepare("SELECT DISTINCT action FROM activity_events ORDER BY action").all<{ action: string }>();
    return rows.map((row) => row.action);
  }

  count(projectId?: string): number {
    const row = projectId
      ? this.ctx.db
          .prepare("SELECT COUNT(*) AS count FROM activity_events WHERE project_id = ?")
          .get<{ count: number }>(projectId)
      : this.ctx.db.prepare("SELECT COUNT(*) AS count FROM activity_events").get<{ count: number }>();
    return Number(row?.count ?? 0);
  }
}
