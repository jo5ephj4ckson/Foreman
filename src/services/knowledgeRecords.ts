import { newId } from "@/domain/id";
import type {
  Actor,
  Confidence,
  KnowledgeEntry,
  KnowledgeKind,
  KnowledgeStatus,
  Provenance,
  SourceType,
} from "@/domain/types";
import { assertProvenanceAllowed } from "@/domain/provenance";
import { ValidationError } from "@/domain/errors";
import { toKnowledge, type KnowledgeRow } from "@/db/mappers";
import type { ServiceContext } from "@/services/context";

/**
 * Internal write path for project memory, shared by the knowledge service and by
 * services that must materialise structured records (decisions, findings,
 * verifications, failed approaches) as memory entries.
 *
 * Provenance is enforced here, so no service can accidentally record an agent
 * inference as human knowledge.
 */

export interface InsertKnowledgeInput {
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  provenance: Provenance;
  status?: KnowledgeStatus;
  confidence?: Confidence | null;
  sourceType: SourceType;
  sourceId?: string | null;
  issueId?: string | null;
  tags?: string[];
  supersedesId?: string | null;
  supersededById?: string | null;
}

export function insertKnowledgeEntry(
  ctx: ServiceContext,
  actor: Actor,
  input: InsertKnowledgeInput,
): KnowledgeEntry {
  assertProvenanceAllowed(actor, input.provenance);
  if (input.title.trim().length === 0) throw new ValidationError("Knowledge title is required.");
  if (input.body.trim().length === 0) throw new ValidationError("Knowledge body is required.");

  const id = newId();
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO knowledge_entries (
        id, project_id, kind, title, body, provenance, status, confidence,
        source_type, source_id, author_type, author_id, issue_id, tags,
        supersedes_id, superseded_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.projectId,
      input.kind,
      input.title.trim(),
      input.body.trim(),
      input.provenance,
      input.status ?? "active",
      input.confidence ?? null,
      input.sourceType,
      input.sourceId ?? null,
      actor.type,
      actor.id,
      input.issueId ?? null,
      JSON.stringify(input.tags ?? []),
      input.supersedesId ?? null,
      input.supersededById ?? null,
      now,
      now,
    );

  return {
    id,
    projectId: input.projectId,
    kind: input.kind,
    title: input.title.trim(),
    body: input.body.trim(),
    provenance: input.provenance,
    status: input.status ?? "active",
    confidence: input.confidence ?? null,
    sourceType: input.sourceType,
    sourceId: input.sourceId ?? null,
    authorType: actor.type,
    authorId: actor.id,
    issueId: input.issueId ?? null,
    tags: input.tags ?? [],
    supersedesId: input.supersedesId ?? null,
    supersededById: input.supersededById ?? null,
    createdAt: now,
    updatedAt: now,
  };
}

export function getKnowledgeRow(ctx: ServiceContext, id: string): KnowledgeEntry | null {
  const row = ctx.db.prepare("SELECT * FROM knowledge_entries WHERE id = ?").get<KnowledgeRow>(id);
  return row ? toKnowledge(row) : null;
}

export function setKnowledgeStatus(
  ctx: ServiceContext,
  id: string,
  status: KnowledgeStatus,
): void {
  ctx.db
    .prepare("UPDATE knowledge_entries SET status = ?, updated_at = ? WHERE id = ?")
    .run(status, ctx.now(), id);
}
