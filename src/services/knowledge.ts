import {
  CONFIDENCES,
  KNOWLEDGE_KINDS,
  PROVENANCES,
  type Actor,
  type Confidence,
  type KnowledgeEntry,
  type KnowledgeKind,
  type Provenance,
  type SourceType,
} from "@/domain/types";
import { ConflictError, NotFoundError, ProvenanceError, ValidationError } from "@/domain/errors";
import { assertProvenanceAllowed, assertVerificationProvenance } from "@/domain/provenance";
import { toKnowledge, type KnowledgeRow } from "@/db/mappers";
import {
  enumList,
  limitOf,
  optionalEnum,
  optionalText,
  recordActivity,
  requireEnum,
  requireHuman,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";
import {
  getKnowledgeRow,
  insertKnowledgeEntry,
  setKnowledgeStatus,
} from "@/services/knowledgeRecords";

export interface AddKnowledgeInput {
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  provenance?: Provenance;
  confidence?: Confidence | null;
  issueId?: string | null;
  sourceType?: SourceType;
  sourceId?: string | null;
  tags?: string[];
  verificationId?: string | null;
}

export interface KnowledgeFilters {
  kinds?: KnowledgeKind[];
  statuses?: Array<"active" | "superseded" | "retracted">;
  provenances?: Provenance[];
  issueId?: string;
  search?: string;
  limit?: number;
}

export class KnowledgeService {
  constructor(private readonly ctx: ServiceContext) {}

  add(actor: Actor, input: AddKnowledgeInput): KnowledgeEntry {
    const project = requireProject(this.ctx, input.projectId);
    const kind = requireEnum(input.kind, KNOWLEDGE_KINDS, "Knowledge kind");
    const title = requireText(input.title, "Knowledge title", { min: 3, max: 200 });
    const body = requireText(input.body, "Knowledge body", { min: 3, max: 10000 });
    const provenance = this.resolveProvenance(actor, input.provenance);
    assertVerificationProvenance(provenance, input.verificationId ?? null);
    const confidence = optionalEnum(input.confidence, CONFIDENCES, "Confidence");

    if (input.verificationId) {
      const verification = this.ctx.db
        .prepare("SELECT id, project_id, result FROM verifications WHERE id = ?")
        .get<{ id: string; project_id: string; result: string }>(input.verificationId);
      if (!verification) throw new NotFoundError("Verification not found.");
      if (verification.project_id !== input.projectId) {
        throw new NotFoundError("Verification does not belong to this project.");
      }
      if (verification.result !== "passed") {
        throw new ValidationError("Only a passing verification can support “verified” provenance.");
      }
    }

    if (input.issueId) {
      const issue = this.ctx.db
        .prepare("SELECT project_id FROM issues WHERE id = ?")
        .get<{ project_id: string }>(input.issueId);
      if (!issue) throw new NotFoundError("Issue not found.");
      if (issue.project_id !== input.projectId) {
        throw new NotFoundError("Issue does not belong to this project.");
      }
    }

    return this.ctx.db.transaction(() => {
      const entry = insertKnowledgeEntry(this.ctx, actor, {
        projectId: input.projectId,
        kind,
        title,
        body,
        provenance,
        confidence,
        sourceType: input.sourceType ?? (kind === "reference" ? "human" : "human"),
        sourceId: input.sourceId ?? null,
        issueId: input.issueId ?? null,
        tags: input.tags ?? [],
      });

      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: input.issueId ?? null,
        actor,
        action: "knowledge.added",
        summary: `Knowledge added (${kind.replace(/_/g, " ")}): ${title}`,
        entityType: "knowledge_entry",
        entityId: entry.id,
        after: { kind, title, provenance, project: project.name },
      });

      return entry;
    });
  }

  get(entryId: string): KnowledgeEntry {
    const entry = getKnowledgeRow(this.ctx, entryId);
    if (!entry) throw new NotFoundError(`Knowledge entry ${entryId} was not found.`);
    return entry;
  }

  list(projectId: string, filters: KnowledgeFilters = {}): KnowledgeEntry[] {
    requireProject(this.ctx, projectId);
    const clauses: string[] = ["project_id = ?"];
    const params: Array<string | number> = [projectId];

    const kinds = filters.kinds && filters.kinds.length > 0 ? filters.kinds : [];
    if (kinds.length > 0) {
      clauses.push(`kind IN (${kinds.map(() => "?").join(", ")})`);
      params.push(...kinds);
    }
    const statuses = filters.statuses && filters.statuses.length > 0 ? filters.statuses : [];
    if (statuses.length > 0) {
      clauses.push(`status IN (${statuses.map(() => "?").join(", ")})`);
      params.push(...statuses);
    }
    if (filters.provenances && filters.provenances.length > 0) {
      clauses.push(`provenance IN (${filters.provenances.map(() => "?").join(", ")})`);
      params.push(...filters.provenances);
    }
    if (filters.issueId) {
      clauses.push("issue_id = ?");
      params.push(filters.issueId);
    }
    if (filters.search) {
      clauses.push("(title LIKE ? OR body LIKE ?)");
      const like = `%${filters.search}%`;
      params.push(like, like);
    }

    params.push(limitOf(filters.limit, 200, 1000));
    const sql = `SELECT * FROM knowledge_entries WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT ?`;
    return this.ctx.db.prepare(sql).all<KnowledgeRow>(...params).map(toKnowledge);
  }

  /** Promotion of a statement to verified truth is human-only and evidence-backed. */
  promoteToVerified(actor: Actor, entryId: string, verificationId: string): KnowledgeEntry {
    requireHuman(actor, "Promoting knowledge to verified");
    const entry = this.get(entryId);
    if (entry.provenance === "verified") throw new ConflictError("Entry is already verified.");
    if (entry.status !== "active") throw new ConflictError("Only an active entry can be verified.");

    const verification = this.ctx.db
      .prepare("SELECT id, project_id, result, method FROM verifications WHERE id = ?")
      .get<{ id: string; project_id: string; result: string; method: string }>(verificationId);
    if (!verification) throw new NotFoundError("Verification not found.");
    if (verification.project_id !== entry.projectId) {
      throw new NotFoundError("Verification does not belong to this project.");
    }
    if (verification.result !== "passed") {
      throw new ValidationError("Only a passing verification can promote an entry to verified.");
    }

    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE knowledge_entries SET provenance = 'verified', updated_at = ? WHERE id = ?")
        .run(this.ctx.now(), entryId);
      recordActivity(this.ctx, {
        projectId: entry.projectId,
        issueId: entry.issueId,
        actor,
        action: "knowledge.verified",
        summary: `Knowledge verified: ${entry.title}`,
        entityType: "knowledge_entry",
        entityId: entry.id,
        before: { provenance: entry.provenance },
        after: { provenance: "verified", verificationId },
        metadata: { verificationMethod: verification.method },
      });
    });

    return this.get(entryId);
  }

  supersede(
    actor: Actor,
    entryId: string,
    input: { title: string; body: string; provenance?: Provenance; confidence?: Confidence | null; tags?: string[] },
  ): KnowledgeEntry {
    requireHuman(actor, "Superseding project knowledge");
    const existing = this.get(entryId);
    if (existing.status !== "active") throw new ConflictError("Only an active entry can be superseded.");
    const title = requireText(input.title, "Knowledge title", { min: 3, max: 200 });
    const body = requireText(input.body, "Knowledge body", { min: 3, max: 10000 });
    const provenance = this.resolveProvenance(actor, input.provenance);
    const confidence = optionalEnum(input.confidence, CONFIDENCES, "Confidence");

    return this.ctx.db.transaction(() => {
      const replacement = insertKnowledgeEntry(this.ctx, actor, {
        projectId: existing.projectId,
        kind: existing.kind,
        title,
        body,
        provenance,
        confidence,
        sourceType: existing.sourceType,
        sourceId: existing.sourceId,
        issueId: existing.issueId,
        tags: input.tags ?? existing.tags,
        supersedesId: existing.id,
      });
      this.ctx.db
        .prepare(
          "UPDATE knowledge_entries SET status = 'superseded', superseded_by_id = ?, updated_at = ? WHERE id = ?",
        )
        .run(replacement.id, this.ctx.now(), existing.id);

      recordActivity(this.ctx, {
        projectId: existing.projectId,
        issueId: existing.issueId,
        actor,
        action: "knowledge.superseded",
        summary: `Knowledge superseded: “${existing.title}” → “${replacement.title}”`,
        entityType: "knowledge_entry",
        entityId: replacement.id,
        before: { id: existing.id, title: existing.title, provenance: existing.provenance },
        after: { id: replacement.id, title: replacement.title, provenance: replacement.provenance },
      });

      return replacement;
    });
  }

  retract(actor: Actor, entryId: string, reason: string): KnowledgeEntry {
    requireHuman(actor, "Retracting knowledge");
    const entry = this.get(entryId);
    if (entry.status === "retracted") throw new ConflictError("Entry is already retracted.");
    const note = requireText(reason, "Retraction reason", { min: 5, max: 1000 });
    this.ctx.db.transaction(() => {
      setKnowledgeStatus(this.ctx, entryId, "retracted");
      recordActivity(this.ctx, {
        projectId: entry.projectId,
        issueId: entry.issueId,
        actor,
        action: "knowledge.retracted",
        summary: `Knowledge retracted: ${entry.title}`,
        entityType: "knowledge_entry",
        entityId: entry.id,
        before: { status: entry.status },
        after: { status: "retracted" },
        metadata: { reason: note },
      });
    });
    return this.get(entryId);
  }

  private resolveProvenance(actor: Actor, requested: Provenance | undefined): Provenance {
    const provenance: Provenance =
      requested ?? (actor.type === "human" ? "human_provided" : actor.type === "agent" ? "agent_inferred" : "observed");
    if (actor.type === "agent" && provenance !== "agent_discovered" && provenance !== "agent_inferred") {
      throw new ProvenanceError("An agent can only record discovered or inferred information.");
    }
    assertProvenanceAllowed(actor, provenance);
    if (provenance === "superseded") {
      throw new ValidationError("Use supersede() to mark information superseded.");
    }
    return provenance;
  }
}

export const KNOWLEDGE_FILTER_VALUES = {
  kinds: KNOWLEDGE_KINDS,
  provenances: PROVENANCES,
};

/* Keep enumList referenced for callers that build filters from form data. */
export { enumList, optionalText };
