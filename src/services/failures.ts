import { newId } from "@/domain/id";
import type { Actor, FailedApproach, Provenance } from "@/domain/types";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { assertProvenanceAllowed } from "@/domain/provenance";
import { toFailedApproach, type FailedApproachRow } from "@/db/mappers";
import {
  limitOf,
  optionalText,
  recordActivity,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";
import { insertKnowledgeEntry } from "@/services/knowledgeRecords";

export interface RecordFailureInput {
  projectId: string;
  issueId?: string | null;
  agentRunId?: string | null;
  title: string;
  approach: string;
  whyFailed: string;
  evidence?: string | null;
  provenance?: Provenance;
}

/**
 * Failed approaches are first-class memory: they are injected into future task
 * packages so a new agent does not repeat a known dead end.
 */
export class FailedApproachesService {
  constructor(private readonly ctx: ServiceContext) {}

  record(actor: Actor, input: RecordFailureInput): FailedApproach {
    requireProject(this.ctx, input.projectId);
    const title = requireText(input.title, "Failure title", { min: 3, max: 200 });
    const approach = requireText(input.approach, "Approach", { min: 5, max: 5000 });
    const whyFailed = requireText(input.whyFailed, "Why it failed", { min: 5, max: 5000 });
    const evidence = optionalText(input.evidence, "Evidence", 5000);
    const provenance: Provenance =
      input.provenance ?? (actor.type === "human" ? "human_provided" : "agent_discovered");
    assertProvenanceAllowed(actor, provenance);

    if (input.issueId) {
      const issue = this.ctx.db
        .prepare("SELECT project_id FROM issues WHERE id = ?")
        .get<{ project_id: string }>(input.issueId);
      if (!issue) throw new NotFoundError("Issue not found.");
      if (issue.project_id !== input.projectId) throw new NotFoundError("Issue is from another project.");
    }
    if (input.agentRunId) {
      const run = this.ctx.db
        .prepare("SELECT project_id FROM agent_runs WHERE id = ?")
        .get<{ project_id: string }>(input.agentRunId);
      if (!run) throw new NotFoundError("Agent run not found.");
      if (run.project_id !== input.projectId) throw new NotFoundError("Agent run is from another project.");
    }

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO failed_approaches (
            id, project_id, issue_id, agent_run_id, title, approach, why_failed,
            evidence, provenance, created_by_type, created_by_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.issueId ?? null,
          input.agentRunId ?? null,
          title,
          approach,
          whyFailed,
          evidence,
          provenance,
          actor.type,
          actor.id,
          now,
        );

      insertKnowledgeEntry(this.ctx, actor, {
        projectId: input.projectId,
        kind: "failed_approach",
        title,
        body: [
          `Approach: ${approach}`,
          `Why it failed: ${whyFailed}`,
          evidence ? `Evidence: ${evidence}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
        provenance,
        sourceType: "failed_approach",
        sourceId: id,
        issueId: input.issueId ?? null,
        tags: ["failed_approach"],
      });

      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "failed_approach.recorded",
        summary: `Failed approach recorded: ${title}`,
        entityType: "failed_approach",
        entityId: id,
        after: { title, approach, whyFailed, provenance },
      });

      return this.get(id);
    });
  }

  get(failureId: string): FailedApproach {
    const row = this.ctx.db
      .prepare("SELECT * FROM failed_approaches WHERE id = ?")
      .get<FailedApproachRow>(failureId);
    if (!row) throw new NotFoundError(`Failed approach ${failureId} was not found.`);
    return toFailedApproach(row);
  }

  listForProject(projectId: string, options: { issueId?: string; limit?: number } = {}): FailedApproach[] {
    if (options.issueId) {
      return this.ctx.db
        .prepare(
          "SELECT * FROM failed_approaches WHERE project_id = ? AND (issue_id = ? OR issue_id IS NULL) ORDER BY created_at DESC LIMIT ?",
        )
        .all<FailedApproachRow>(projectId, options.issueId, limitOf(options.limit, 100, 500))
        .map(toFailedApproach);
    }
    return this.ctx.db
      .prepare("SELECT * FROM failed_approaches WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<FailedApproachRow>(projectId, limitOf(options.limit, 100, 500))
      .map(toFailedApproach);
  }
}
