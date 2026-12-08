import { newId } from "@/domain/id";
import {
  CONFIDENCES,
  FINDING_KINDS,
  type Actor,
  type Confidence,
  type Finding,
  type FindingKind,
  type Provenance,
} from "@/domain/types";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { assertProvenanceAllowed } from "@/domain/provenance";
import { toFinding, type FindingRow } from "@/db/mappers";
import {
  limitOf,
  optionalEnum,
  optionalText,
  recordActivity,
  requireHuman,
  requireIssue,
  requireText,
  type ServiceContext,
} from "@/services/context";
import { createSystemFlag } from "@/services/contradictions";
import { insertKnowledgeEntry } from "@/services/knowledgeRecords";

export interface AddFindingInput {
  issueId: string;
  title: string;
  statement: string;
  kind?: FindingKind;
  provenance?: Provenance;
  confidence?: Confidence | null;
  evidence?: string | null;
  agentRunId?: string | null;
  contradictsFindingId?: string | null;
}

export class FindingsService {
  constructor(private readonly ctx: ServiceContext) {}

  add(actor: Actor, input: AddFindingInput): Finding {
    const issue = requireIssue(this.ctx, input.issueId);
    const title = requireText(input.title, "Finding title", { min: 3, max: 200 });
    const statement = requireText(input.statement, "Finding statement", { min: 5, max: 10000 });
    const kind = optionalEnum(input.kind, FINDING_KINDS, "Finding kind") ?? "finding";
    const confidence = optionalEnum(input.confidence, CONFIDENCES, "Confidence");
    const evidence = optionalText(input.evidence, "Evidence", 5000);
    const provenance: Provenance =
      input.provenance ?? (actor.type === "agent" ? "agent_discovered" : "observed");

    if (actor.type === "agent" && provenance !== "agent_discovered" && provenance !== "agent_inferred") {
      throw new ValidationError("An agent finding must be agent_discovered or agent_inferred.");
    }
    if (provenance === "verified" || provenance === "human_provided") {
      if (actor.type !== "human") {
        throw new ValidationError("Only a human can record a human-provided or verified finding.");
      }
      if (provenance === "verified") {
        throw new ValidationError(
          "Findings cannot be recorded as verified. Record a verification and use it to promote knowledge.",
        );
      }
    }
    assertProvenanceAllowed(actor, provenance);

    if (input.agentRunId) {
      const run = this.ctx.db
        .prepare("SELECT issue_id, project_id FROM agent_runs WHERE id = ?")
        .get<{ issue_id: string; project_id: string }>(input.agentRunId);
      if (!run) throw new NotFoundError("Agent run not found.");
      if (run.issue_id !== issue.id) throw new ValidationError("Agent run belongs to a different issue.");
    }

    let contradicts: Finding | null = null;
    if (input.contradictsFindingId) {
      const row = this.ctx.db
        .prepare("SELECT * FROM findings WHERE id = ?")
        .get<FindingRow>(input.contradictsFindingId);
      if (!row) throw new NotFoundError("The contradicted finding was not found.");
      contradicts = toFinding(row);
      if (contradicts.issueId !== issue.id) {
        throw new ValidationError("Findings can only contradict findings on the same issue.");
      }
    }

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO findings (
            id, project_id, issue_id, agent_run_id, title, statement, kind, provenance,
            confidence, evidence, status, contradicts_finding_id, created_by_type,
            created_by_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .run(
          id,
          issue.projectId,
          issue.id,
          input.agentRunId ?? null,
          title,
          statement,
          kind,
          provenance,
          confidence,
          evidence,
          input.contradictsFindingId ?? null,
          actor.type,
          actor.id,
          now,
        );

      insertKnowledgeEntry(this.ctx, actor, {
        projectId: issue.projectId,
        kind: "investigation_finding",
        title,
        body: evidence ? `${statement}\nEvidence: ${evidence}` : statement,
        provenance,
        confidence,
        sourceType: "finding",
        sourceId: id,
        issueId: issue.id,
        tags: ["finding", kind],
      });

      if (contradicts) {
        createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "conflicting_findings",
          severity: "advisory",
          summary: `Contradictory findings on “${issue.title}”`,
          detail: `“${title}” is recorded as contradicting “${contradicts.title}”. A human must decide which evidence holds.`,
          relatedType: "finding",
          relatedId: id,
        });
      }

      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "finding.added",
        summary: `Finding recorded (${provenance}): ${title}`,
        entityType: "finding",
        entityId: id,
        after: { title, kind, provenance, confidence, contradictsFindingId: input.contradictsFindingId ?? null },
      });

      const row = this.ctx.db.prepare("SELECT * FROM findings WHERE id = ?").get<FindingRow>(id);
      if (!row) throw new NotFoundError("Finding was not persisted.");
      return toFinding(row);
    });
  }

  /**
   * A human can refute or supersede a finding. Its mirrored knowledge entry is
   * retracted so it stops entering future context packages; the finding row and
   * the audit event remain for history.
   */
  setStatus(
    actor: Actor,
    findingId: string,
    input: { status: "superseded" | "refuted"; reason: string },
  ): Finding {
    requireHuman(actor, "Changing a finding's status");
    if (input.status !== "superseded" && input.status !== "refuted") {
      throw new ValidationError("A finding can only be superseded or refuted.");
    }
    const existing = this.ctx.db
      .prepare("SELECT * FROM findings WHERE id = ?")
      .get<FindingRow>(findingId);
    if (!existing) throw new NotFoundError(`Finding ${findingId} was not found.`);
    const finding = toFinding(existing);
    if (finding.status !== "active") {
      throw new ConflictError(`Finding is already ${finding.status}.`);
    }
    const reason = requireText(input.reason, "Reason", { min: 5, max: 2000 });
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE findings SET status = ? WHERE id = ?")
        .run(input.status, findingId);
      this.ctx.db
        .prepare(
          "UPDATE knowledge_entries SET status = 'retracted', updated_at = ? WHERE source_type = 'finding' AND source_id = ? AND status = 'active'",
        )
        .run(now, findingId);
      recordActivity(this.ctx, {
        projectId: finding.projectId,
        issueId: finding.issueId,
        actor,
        action: `finding.${input.status}`,
        summary: `Finding ${input.status}: ${finding.title} — ${reason}`,
        entityType: "finding",
        entityId: findingId,
        before: { status: finding.status },
        after: { status: input.status },
        metadata: { reason },
      });
      const updated = this.ctx.db
        .prepare("SELECT * FROM findings WHERE id = ?")
        .get<FindingRow>(findingId);
      if (!updated) throw new NotFoundError("Finding was not persisted.");
      return toFinding(updated);
    });
  }

  listForIssue(issueId: string, options: { includeInactive?: boolean } = {}): Finding[] {
    requireIssue(this.ctx, issueId);
    const includeInactive = options.includeInactive ?? false;
    const sql = includeInactive
      ? "SELECT * FROM findings WHERE issue_id = ? ORDER BY created_at ASC LIMIT ?"
      : "SELECT * FROM findings WHERE issue_id = ? AND status = 'active' ORDER BY created_at ASC LIMIT ?";
    return this.ctx.db
      .prepare(sql)
      .all<FindingRow>(issueId, limitOf(undefined, 200, 500))
      .map(toFinding);
  }
}
