import { newId } from "@/domain/id";
import {
  VERIFICATION_KINDS,
  VERIFICATION_RESULTS,
  type Actor,
  type ContradictionFlag,
  type Verification,
  type VerificationKind,
  type VerificationPerformer,
  type VerificationResult,
} from "@/domain/types";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { toVerification, type VerificationRow } from "@/db/mappers";
import {
  limitOf,
  optionalText,
  recordActivity,
  requireEnum,
  requireHuman,
  requireIssue,
  requireText,
  type ServiceContext,
} from "@/services/context";
import { createSystemFlag } from "@/services/contradictions";
import { insertKnowledgeEntry } from "@/services/knowledgeRecords";

export interface RecordVerificationInput {
  issueId: string;
  kind: VerificationKind;
  method: string;
  result: VerificationResult;
  performedByType: VerificationPerformer;
  evidence?: string | null;
  notes?: string | null;
  implementationId?: string | null;
  agentRunId?: string | null;
}

/**
 * Verification records are append-only evidence. They are separate from agent
 * claims and from implementation records, and only a human can record a human
 * verification.
 */
export class VerificationsService {
  constructor(private readonly ctx: ServiceContext) {}

  record(actor: Actor, input: RecordVerificationInput): { verification: Verification; flags: ContradictionFlag[] } {
    requireHuman(actor, "Recording a verification");
    const issue = requireIssue(this.ctx, input.issueId);
    if (issue.state === "ACCEPTED" || issue.state === "CANCELLED") {
      throw new ValidationError(
        `Cannot record verification while the issue is ${issue.state}. Reopen it first.`,
      );
    }

    const kind = requireEnum(input.kind, VERIFICATION_KINDS, "Verification kind");
    const method = requireText(input.method, "Verification method", { min: 3, max: 500 });
    const result = requireEnum(input.result, VERIFICATION_RESULTS, "Verification result");
    const performedByType = requireEnum(
      input.performedByType,
      ["human", "agent", "tool"] as const,
      "Performer type",
    );
    const evidence = optionalText(input.evidence, "Verification evidence", 5000);
    const notes = optionalText(input.notes, "Verification notes", 5000);

    if (result === "passed" && !evidence) {
      throw new ValidationError(
        "A passing verification requires evidence: what was checked, how, and what was observed.",
      );
    }

    let performedById = actor.id;
    if (performedByType === "agent" && !input.agentRunId) {
      throw new ValidationError("An agent verification must reference the agent run that performed it.");
    }

    // Any linked run is evidence about this project and issue. Validate the link
    // regardless of who performed the check, not only for agent performers.
    if (input.agentRunId) {
      const run = this.ctx.db
        .prepare(
          `SELECT id, project_id, issue_id, agent_id, run_kind, status, simulated,
                  agent_claim, completed_at
           FROM agent_runs WHERE id = ?`,
        )
        .get<{
          id: string;
          project_id: string;
          issue_id: string;
          agent_id: string;
          run_kind: string;
          status: string;
          simulated: number;
          agent_claim: string | null;
          completed_at: string | null;
        }>(input.agentRunId);
      if (!run) throw new NotFoundError("Agent run not found.");
      if (run.project_id !== issue.projectId) {
        throw new NotFoundError("Agent run is from another project.");
      }
      if (run.issue_id !== issue.id) throw new ValidationError("Agent run belongs to a different issue.");
      if (run.run_kind !== "verification" && run.run_kind !== "review") {
        throw new ValidationError("Only a verification or review run can be linked to a verification.");
      }
      if (run.status !== "result_recorded") {
        throw new ValidationError(
          "A verification must reference a run with a recorded result. A prepared or dispatched run has not produced evidence.",
        );
      }
      if (Number(run.simulated) === 1) {
        throw new ValidationError(
          "A simulated run cannot provide verification evidence. Use a real reviewer or resolve the simulation first.",
        );
      }

      const latestImplementation = this.ctx.db
        .prepare(
          "SELECT created_at FROM implementations WHERE issue_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )
        .get<{ created_at: string }>(issue.id);
      if (
        latestImplementation &&
        (!run.completed_at || run.completed_at <= latestImplementation.created_at)
      ) {
        throw new ValidationError(
          "This verification run completed before the latest implementation claim. Old evidence cannot verify new work; run the check again.",
        );
      }
      if (result === "passed" && run.agent_claim !== "succeeded") {
        throw new ValidationError(
          `A passing verification cannot cite a run whose agent claim was “${run.agent_claim ?? "none"}”. Record a failed verification or rerun the check.`,
        );
      }

      if (performedByType === "agent") {
        performedById = run.agent_id;
      }
    } else if (performedByType === "tool") {
      performedById = "tool:manual";
    }

    if (input.implementationId) {
      const implementation = this.ctx.db
        .prepare("SELECT issue_id FROM implementations WHERE id = ?")
        .get<{ issue_id: string }>(input.implementationId);
      if (!implementation) throw new NotFoundError("Implementation not found.");
      if (implementation.issue_id !== issue.id) {
        throw new ValidationError("Implementation belongs to a different issue.");
      }
    }

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO verifications (
            id, project_id, issue_id, implementation_id, agent_run_id, kind, method,
            performed_by_type, performed_by_id, result, evidence, notes, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          issue.projectId,
          issue.id,
          input.implementationId ?? null,
          input.agentRunId ?? null,
          kind,
          method,
          performedByType,
          performedById,
          result,
          evidence,
          notes,
          now,
        );

      insertKnowledgeEntry(this.ctx, actor, {
        projectId: issue.projectId,
        kind: "verification_result",
        title: `${kind.replace(/_/g, " ")} — ${result}: ${method}`,
        body: [
          `Result: ${result}`,
          evidence ? `Evidence: ${evidence}` : null,
          notes ? `Notes: ${notes}` : null,
          `Performed by: ${performedByType}`,
        ]
          .filter(Boolean)
          .join("\n"),
        provenance: performedByType === "human" ? "human_provided" : "observed",
        sourceType: "verification",
        sourceId: id,
        issueId: issue.id,
        tags: ["verification", result, kind],
      });

      const flags: ContradictionFlag[] = [];

      if (result === "failed") {
        const successfulRun = this.ctx.db
          .prepare(
            `SELECT id, agent_claim FROM agent_runs
             WHERE issue_id = ? AND agent_claim = 'succeeded'
             ORDER BY created_at DESC LIMIT 1`,
          )
          .get<{ id: string; agent_claim: string }>(issue.id);
        if (successfulRun) {
          const flag = createSystemFlag(this.ctx, {
            projectId: issue.projectId,
            issueId: issue.id,
            kind: "claim_vs_verification",
            severity: "advisory",
            summary: `An agent claimed success, but “${method}” failed`,
            detail: `The agent's claim is not evidence. Verification “${method}” returned ${result}. Required: ${evidence ?? "no evidence supplied"}.`,
            relatedType: "verification",
            relatedId: id,
          });
          if (flag) flags.push(flag);
        }
      }

      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "verification.recorded",
        summary: `Verification ${result} (${kind}, ${performedByType}): ${method}`,
        entityType: "verification",
        entityId: id,
        after: {
          kind,
          method,
          result,
          performedByType,
          performedById,
          evidence,
          implementationId: input.implementationId ?? null,
          agentRunId: input.agentRunId ?? null,
        },
      });

      const row = this.ctx.db.prepare("SELECT * FROM verifications WHERE id = ?").get<VerificationRow>(id);
      if (!row) throw new NotFoundError("Verification was not persisted.");
      return { verification: toVerification(row), flags };
    });
  }

  listForIssue(issueId: string): Verification[] {
    requireIssue(this.ctx, issueId);
    return this.ctx.db
      .prepare("SELECT * FROM verifications WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?")
      .all<VerificationRow>(issueId, limitOf(undefined, 200, 500))
      .map(toVerification);
  }

  latest(issueId: string): Verification | null {
    const row = this.ctx.db
      .prepare("SELECT * FROM verifications WHERE issue_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get<VerificationRow>(issueId);
    return row ? toVerification(row) : null;
  }

  listForProject(
    projectId: string,
    options: { result?: VerificationResult; limit?: number } = {},
  ): Verification[] {
    if (options.result) {
      return this.ctx.db
        .prepare(
          "SELECT * FROM verifications WHERE project_id = ? AND result = ? ORDER BY created_at DESC LIMIT ?",
        )
        .all<VerificationRow>(projectId, options.result, limitOf(options.limit, 200, 500))
        .map(toVerification);
    }
    return this.ctx.db
      .prepare("SELECT * FROM verifications WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<VerificationRow>(projectId, limitOf(options.limit, 200, 500))
      .map(toVerification);
  }

  failedRecently(projectId: string, sinceIso: string): Verification[] {
    return this.ctx.db
      .prepare(
        "SELECT * FROM verifications WHERE project_id = ? AND result = 'failed' AND created_at >= ? ORDER BY created_at DESC LIMIT ?",
      )
      .all<VerificationRow>(projectId, sinceIso, limitOf(undefined, 50, 200))
      .map(toVerification);
  }
}
