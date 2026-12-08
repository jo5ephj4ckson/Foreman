import { newId } from "@/domain/id";
import {
  DECISION_STATUSES,
  type Actor,
  type Decision,
  type DecisionOption,
  type DecisionStatus,
  type Provenance,
} from "@/domain/types";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { assertProvenanceAllowed } from "@/domain/provenance";
import { toDecision, type DecisionRow } from "@/db/mappers";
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
import { insertKnowledgeEntry } from "@/services/knowledgeRecords";

export interface ProposeDecisionInput {
  projectId: string;
  issueId?: string | null;
  title: string;
  context: string;
  decision: string;
  rationale?: string | null;
  options?: DecisionOption[];
  supersedesId?: string | null;
  provenance?: Provenance;
}

export interface DecisionFilters {
  projectId?: string;
  issueId?: string;
  statuses?: DecisionStatus[];
  limit?: number;
}

function normalizeOptions(input: unknown): DecisionOption[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw new ValidationError("Options must be a list.");
  return input.map((option, index) => {
    if (typeof option === "string") {
      if (option.trim().length === 0) throw new ValidationError(`Option ${index + 1} is empty.`);
      return { label: option.trim() };
    }
    if (typeof option !== "object" || option === null) {
      throw new ValidationError(`Option ${index + 1} is invalid.`);
    }
    const record = option as Record<string, unknown>;
    const label = requireText(record.label, `Option ${index + 1} label`, { min: 1, max: 300 });
    const pros = optionalText(record.pros, `Option ${index + 1} pros`, 1000);
    const cons = optionalText(record.cons, `Option ${index + 1} cons`, 1000);
    return { label, ...(pros ? { pros } : {}), ...(cons ? { cons } : {}) };
  });
}

export class DecisionsService {
  constructor(private readonly ctx: ServiceContext) {}

  propose(actor: Actor, input: ProposeDecisionInput): Decision {
    const project = requireProject(this.ctx, input.projectId);
    const title = requireText(input.title, "Decision title", { min: 3, max: 200 });
    const context = requireText(input.context, "Decision context", { min: 10, max: 5000 });
    const decision = requireText(input.decision, "Proposed decision", { min: 5, max: 5000 });
    const rationale = optionalText(input.rationale, "Rationale", 5000);
    const options = normalizeOptions(input.options);
    const provenance: Provenance =
      input.provenance ?? (actor.type === "human" ? "human_provided" : "agent_inferred");
    assertProvenanceAllowed(actor, provenance);
    if (provenance === "verified") {
      throw new ValidationError("A decision cannot be recorded as verified evidence.");
    }

    if (input.issueId) {
      const issue = this.ctx.db
        .prepare("SELECT project_id FROM issues WHERE id = ?")
        .get<{ project_id: string }>(input.issueId);
      if (!issue) throw new NotFoundError("Issue not found.");
      if (issue.project_id !== input.projectId) throw new NotFoundError("Issue does not belong to this project.");
    }

    if (input.supersedesId) {
      const prior = this.get(input.supersedesId);
      if (prior.projectId !== input.projectId) throw new NotFoundError("Prior decision is from another project.");
      if (prior.status === "superseded") throw new ConflictError("Prior decision is already superseded.");
    }

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO decisions (
            id, project_id, issue_id, title, context, options, decision, rationale,
            status, decided_by_type, decided_by_id, decided_at, supersedes_id,
            provenance, created_by_type, created_by_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', NULL, NULL, NULL, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.issueId ?? null,
          title,
          context,
          JSON.stringify(options),
          decision,
          rationale,
          input.supersedesId ?? null,
          provenance,
          actor.type,
          actor.id,
          now,
          now,
        );

      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "decision.proposed",
        summary: `Decision proposed for ${project.name}: ${title}`,
        entityType: "decision",
        entityId: id,
        after: { title, decision, provenance, options: options.map((option) => option.label) },
      });

      return this.get(id);
    });
  }

  accept(actor: Actor, decisionId: string, rationale?: string | null): Decision {
    requireHuman(actor, "Accepting a decision");
    const decision = this.get(decisionId);
    if (decision.status === "accepted") throw new ConflictError("Decision is already accepted.");
    if (decision.status !== "proposed") throw new ConflictError(`A ${decision.status} decision cannot be accepted.`);
    const note = optionalText(rationale, "Acceptance rationale", 5000);
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `UPDATE decisions SET status = 'accepted', decided_by_type = ?, decided_by_id = ?,
           decided_at = ?, rationale = COALESCE(?, rationale), updated_at = ? WHERE id = ?`,
        )
        .run(actor.type, actor.id, now, note, now, decisionId);

      if (decision.supersedesId) {
        this.ctx.db
          .prepare("UPDATE decisions SET status = 'superseded', updated_at = ? WHERE id = ? AND status IN ('proposed','accepted')")
          .run(now, decision.supersedesId);
      }

      insertKnowledgeEntry(this.ctx, actor, {
        projectId: decision.projectId,
        kind: "human_decision",
        title: `Decision: ${decision.title}`,
        body: [
          `Decision: ${decision.decision}`,
          decision.context ? `Context: ${decision.context}` : null,
          decision.rationale ? `Rationale: ${decision.rationale}` : null,
          note ? `Acceptance note: ${note}` : null,
        ]
          .filter(Boolean)
          .join("\n"),
        provenance: "human_provided",
        sourceType: "decision",
        sourceId: decision.id,
        issueId: decision.issueId,
        tags: ["decision", "accepted"],
      });

      recordActivity(this.ctx, {
        projectId: decision.projectId,
        issueId: decision.issueId,
        actor,
        action: "decision.accepted",
        summary: `Human accepted decision: ${decision.title}`,
        entityType: "decision",
        entityId: decision.id,
        before: { status: decision.status },
        after: { status: "accepted", decidedAt: now },
        metadata: { decision: decision.decision },
      });

      return this.get(decisionId);
    });
  }

  reject(actor: Actor, decisionId: string, reason: string): Decision {
    requireHuman(actor, "Rejecting a decision");
    const decision = this.get(decisionId);
    if (decision.status !== "proposed") throw new ConflictError("Only a proposed decision can be rejected.");
    const note = requireText(reason, "Rejection reason", { min: 5, max: 2000 });
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `UPDATE decisions SET status = 'rejected', decided_by_type = ?, decided_by_id = ?,
           decided_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(actor.type, actor.id, now, now, decisionId);

      insertKnowledgeEntry(this.ctx, actor, {
        projectId: decision.projectId,
        kind: "human_decision",
        title: `Rejected decision: ${decision.title}`,
        body: `Proposal: ${decision.decision}\nRejected because: ${note}`,
        provenance: "human_provided",
        sourceType: "decision",
        sourceId: decision.id,
        issueId: decision.issueId,
        tags: ["decision", "rejected"],
      });

      recordActivity(this.ctx, {
        projectId: decision.projectId,
        issueId: decision.issueId,
        actor,
        action: "decision.rejected",
        summary: `Human rejected decision “${decision.title}”: ${note}`,
        entityType: "decision",
        entityId: decision.id,
        before: { status: decision.status },
        after: { status: "rejected" },
        metadata: { reason: note },
      });

      return this.get(decisionId);
    });
  }

  get(decisionId: string): Decision {
    const row = this.ctx.db.prepare("SELECT * FROM decisions WHERE id = ?").get<DecisionRow>(decisionId);
    if (!row) throw new NotFoundError(`Decision ${decisionId} was not found.`);
    return toDecision(row);
  }

  list(filters: DecisionFilters = {}): Decision[] {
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
      .prepare(`SELECT * FROM decisions ${where} ORDER BY created_at DESC LIMIT ?`)
      .all<DecisionRow>(...params)
      .map(toDecision);
  }

  acceptedForIssue(issueId: string): Decision[] {
    return this.list({ issueId, statuses: ["accepted"] });
  }

  static readonly STATUSES = DECISION_STATUSES;
}
