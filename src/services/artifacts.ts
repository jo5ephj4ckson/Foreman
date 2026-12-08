import { newId } from "@/domain/id";
import { ARTIFACT_KINDS, type Actor, type Artifact, type ArtifactKind } from "@/domain/types";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { toArtifact, type ArtifactRow } from "@/db/mappers";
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

/**
 * References produced during work: links, diffs, logs or notes. Foreman stores
 * references and small text, not binaries. Artifacts are evidence pointers, not
 * verification.
 */
export class ArtifactsService {
  constructor(private readonly ctx: ServiceContext) {}

  attach(
    actor: Actor,
    input: {
      projectId: string;
      issueId?: string | null;
      agentRunId?: string | null;
      name: string;
      kind: ArtifactKind;
      reference?: string | null;
      content?: string | null;
      description?: string | null;
    },
  ): Artifact {
    requireHuman(actor, "Attaching an artifact");
    requireProject(this.ctx, input.projectId);
    const name = requireText(input.name, "Artifact name", { min: 2, max: 200 });
    const kind = requireEnum(input.kind, ARTIFACT_KINDS, "Artifact kind");
    const reference = optionalText(input.reference, "Artifact reference", 2000);
    const content = optionalText(input.content, "Artifact content", 20000);
    const description = optionalText(input.description, "Artifact description", 1000);
    if (!reference && !content) {
      throw new ValidationError("An artifact needs a reference or content.");
    }
    if (input.issueId) {
      const issue = this.ctx.db
        .prepare("SELECT project_id FROM issues WHERE id = ?")
        .get<{ project_id: string }>(input.issueId);
      if (!issue) throw new NotFoundError("Issue not found.");
      if (issue.project_id !== input.projectId) throw new NotFoundError("Issue is from another project.");
    }
    if (input.agentRunId) {
      const run = this.ctx.db
        .prepare("SELECT project_id, issue_id FROM agent_runs WHERE id = ?")
        .get<{ project_id: string; issue_id: string }>(input.agentRunId);
      if (!run) throw new NotFoundError("Agent run not found.");
      if (run.project_id !== input.projectId) {
        throw new NotFoundError("Agent run is from another project.");
      }
      if (input.issueId && run.issue_id !== input.issueId) {
        throw new ValidationError("Agent run belongs to a different issue.");
      }
    }

    const id = newId();
    const now = this.ctx.now();
    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO artifacts (
            id, project_id, issue_id, agent_run_id, name, kind, reference, content,
            description, created_by_type, created_by_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.issueId ?? null,
          input.agentRunId ?? null,
          name,
          kind,
          reference,
          content,
          description,
          actor.type,
          actor.id,
          now,
        );
      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "artifact.attached",
        summary: `Artifact attached (${kind}): ${name}`,
        entityType: "artifact",
        entityId: id,
        after: { name, kind, reference, description },
      });
      const row = this.ctx.db.prepare("SELECT * FROM artifacts WHERE id = ?").get<ArtifactRow>(id);
      if (!row) throw new NotFoundError("Artifact was not persisted.");
      return toArtifact(row);
    });
  }

  listForIssue(issueId: string): Artifact[] {
    return this.ctx.db
      .prepare("SELECT * FROM artifacts WHERE issue_id = ? ORDER BY created_at ASC LIMIT ?")
      .all<ArtifactRow>(issueId, limitOf(undefined, 200, 500))
      .map(toArtifact);
  }

  listForProject(projectId: string): Artifact[] {
    return this.ctx.db
      .prepare("SELECT * FROM artifacts WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<ArtifactRow>(projectId, limitOf(undefined, 200, 500))
      .map(toArtifact);
  }
}
