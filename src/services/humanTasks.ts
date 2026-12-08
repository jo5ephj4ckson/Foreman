import { newId } from "@/domain/id";
import type { Actor, HumanTask } from "@/domain/types";
import { ConflictError, NotFoundError } from "@/domain/errors";
import { toHumanTask, type HumanTaskRow } from "@/db/mappers";
import {
  limitOf,
  optionalText,
  recordActivity,
  requireHuman,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";

/** Tasks only a human can perform; surfaced on the dashboard attention queue. */
export class HumanTasksService {
  constructor(private readonly ctx: ServiceContext) {}

  create(
    actor: Actor,
    input: { projectId: string; issueId?: string | null; title: string; detail?: string | null },
  ): HumanTask {
    requireHuman(actor, "Creating a human task");
    requireProject(this.ctx, input.projectId);
    const title = requireText(input.title, "Task title", { min: 3, max: 200 });
    const detail = optionalText(input.detail, "Task detail", 2000);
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
          `INSERT INTO human_tasks (
            id, project_id, issue_id, title, detail, status, created_by_type,
            created_by_id, created_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, NULL)`,
        )
        .run(id, input.projectId, input.issueId ?? null, title, detail, actor.type, actor.id, now);
      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "human_task.created",
        summary: `Human-only task added: ${title}`,
        entityType: "human_task",
        entityId: id,
        after: { title, detail },
      });
      return this.get(id);
    });
  }

  complete(actor: Actor, taskId: string): HumanTask {
    requireHuman(actor, "Completing a human task");
    const task = this.get(taskId);
    if (task.status !== "open") throw new ConflictError(`Task is already ${task.status}.`);
    const now = this.ctx.now();
    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE human_tasks SET status = 'done', completed_at = ? WHERE id = ?")
        .run(now, taskId);
      recordActivity(this.ctx, {
        projectId: task.projectId,
        issueId: task.issueId,
        actor,
        action: "human_task.completed",
        summary: `Human task completed: ${task.title}`,
        entityType: "human_task",
        entityId: taskId,
        before: { status: task.status },
        after: { status: "done", completedAt: now },
      });
      return this.get(taskId);
    });
  }

  get(taskId: string): HumanTask {
    const row = this.ctx.db.prepare("SELECT * FROM human_tasks WHERE id = ?").get<HumanTaskRow>(taskId);
    if (!row) throw new NotFoundError(`Human task ${taskId} was not found.`);
    return toHumanTask(row);
  }

  list(projectId: string, options: { status?: HumanTask["status"]; limit?: number } = {}): HumanTask[] {
    requireProject(this.ctx, projectId);
    if (options.status) {
      return this.ctx.db
        .prepare("SELECT * FROM human_tasks WHERE project_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?")
        .all<HumanTaskRow>(projectId, options.status, limitOf(options.limit, 100, 500))
        .map(toHumanTask);
    }
    return this.ctx.db
      .prepare("SELECT * FROM human_tasks WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<HumanTaskRow>(projectId, limitOf(options.limit, 100, 500))
      .map(toHumanTask);
  }
}
