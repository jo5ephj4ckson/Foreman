import { newId } from "@/domain/id";
import {
  IMPLEMENTATION_CLAIM_STATUSES,
  type Actor,
  type ContradictionFlag,
  type Implementation,
  type ImplementationClaimStatus,
  type IssueState,
  type ProjectConstraint,
  type FailedApproach,
  type VerificationPerformer,
} from "@/domain/types";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { isAuthorizationActive } from "@/domain/authorization/policy";
import { detectConstraintTension, detectFailedApproachSimilarity } from "@/domain/contradiction";
import {
  toConstraint,
  toFailedApproach,
  toImplementation,
  type AuthorizationRow,
  type ConstraintRow,
  type FailedApproachRow,
  type ImplementationRow,
} from "@/db/mappers";
import {
  limitOf,
  optionalText,
  recordActivity,
  requireHuman,
  requireIssue,
  requireText,
  stringList,
  requireEnum,
  type ServiceContext,
} from "@/services/context";
import { createSystemFlag } from "@/services/contradictions";

const RECORDABLE_STATES: IssueState[] = ["IMPLEMENTING", "AWAITING_VERIFICATION"];

export interface RecordImplementationInput {
  issueId: string;
  summary: string;
  details?: string | null;
  changedScope?: string[];
  commitReference?: string | null;
  claimStatus: ImplementationClaimStatus;
  evidence?: string | null;
  agentRunId?: string | null;
}

export interface RecordedImplementation {
  implementation: Implementation;
  flags: ContradictionFlag[];
}

/**
 * Records an implementation *claim*. This is deliberately not "work complete":
 * it is what an agent or human reports as implemented, which then has to be
 * verified and accepted separately.
 */
export class ImplementationsService {
  constructor(private readonly ctx: ServiceContext) {}

  record(actor: Actor, input: RecordImplementationInput): RecordedImplementation {
    requireHuman(actor, "Recording an implementation");
    const issue = requireIssue(this.ctx, input.issueId);
    if (!RECORDABLE_STATES.includes(issue.state)) {
      throw new ValidationError(
        `Implementation can only be recorded while the issue is implementing or awaiting verification (current state: ${issue.state}).`,
      );
    }
    const summary = requireText(input.summary, "Implementation summary", { min: 5, max: 2000 });
    const details = optionalText(input.details, "Implementation details", 10000);
    const changedScope = stringList(input.changedScope);
    const commitReference = optionalText(input.commitReference, "Commit reference", 200);
    const evidence = optionalText(input.evidence, "Implementation evidence", 5000);
    const claimStatus = requireEnum(input.claimStatus, IMPLEMENTATION_CLAIM_STATUSES, "Claim status");

    let simulatedRun = false;
    let runClaim: string | null = null;
    if (input.agentRunId) {
      const run = this.ctx.db
        .prepare("SELECT issue_id, run_kind, status, simulated, agent_claim FROM agent_runs WHERE id = ?")
        .get<{
          issue_id: string;
          run_kind: string;
          status: string;
          simulated: number;
          agent_claim: string | null;
        }>(input.agentRunId);
      if (!run) throw new NotFoundError("Agent run not found.");
      if (run.issue_id !== issue.id) throw new ValidationError("Agent run belongs to a different issue.");
      if (run.run_kind !== "implementation") {
        throw new ValidationError(
          `An implementation claim must reference an implementation run, not a ${run.run_kind} run.`,
        );
      }
      if (run.status !== "result_recorded") {
        throw new ValidationError(
          "An implementation claim must reference an implementation run with a recorded result.",
        );
      }
      simulatedRun = Number(run.simulated) === 1;
      runClaim = run.agent_claim;
    }

    const authorization = this.activeImplementationAuthorization(issue.id);
    const constraints = this.ctx.db
      .prepare("SELECT * FROM project_constraints WHERE project_id = ? AND status = 'active'")
      .all<ConstraintRow>(issue.projectId)
      .map(toConstraint);
    const failures = this.ctx.db
      .prepare("SELECT * FROM failed_approaches WHERE project_id = ? ORDER BY created_at DESC LIMIT 25")
      .all<FailedApproachRow>(issue.projectId)
      .map(toFailedApproach);

    const tensions = detectConstraintTension(`${summary} ${details ?? ""}`, constraints);
    const repeats = detectFailedApproachSimilarity(`${summary} ${details ?? ""}`, failures);

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO implementations (
            id, project_id, issue_id, agent_run_id, summary, details, changed_scope,
            commit_reference, claimed_complete, claim_status, evidence, status,
            created_by_type, created_by_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'claimed', ?, ?, ?)`,
        )
        .run(
          id,
          issue.projectId,
          issue.id,
          input.agentRunId ?? null,
          summary,
          details,
          JSON.stringify(changedScope),
          commitReference,
          claimStatus === "claimed_complete" ? 1 : 0,
          claimStatus,
          evidence,
          actor.type,
          actor.id,
          now,
        );

      const flags: ContradictionFlag[] = [];

      if (!authorization) {
        const flag = createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "unauthorized_implementation",
          severity: "blocking",
          summary: `Implementation recorded without an active implementation authorization on “${issue.title}”`,
          detail:
            "The claim is preserved in history, but the workflow cannot advance until a human grants implementation scope or resolves this flag with a recorded decision.",
          relatedType: "implementation",
          relatedId: id,
        });
        if (flag) flags.push(flag);
      }

      if (simulatedRun) {
        const flag = createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "unverified_assertion",
          severity: "blocking",
          summary: "Simulated run cannot support a real implementation claim",
          detail:
            "The linked run is a test double. Its output is not evidence of work. Resolve this flag only after a human confirms what, if anything, actually changed.",
          relatedType: "implementation",
          relatedId: id,
        });
        if (flag) flags.push(flag);
      }

      if (runClaim !== null && runClaim !== "succeeded") {
        const flag = createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "unverified_assertion",
          severity: "advisory",
          summary: `Implementation claim cites a run whose agent claim was “${runClaim}”`,
          detail:
            "The linked run did not claim success. A human may still assert that work was completed, but the contradictory evidence is recorded for review.",
          relatedType: "implementation",
          relatedId: id,
        });
        if (flag) flags.push(flag);
      }

      for (const tension of tensions) {
        const flag = createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "constraint_tension",
          severity: "advisory",
          summary: `Possible conflict with constraint on “${issue.title}”`,
          detail: `Constraint: “${tension.constraint.statement}”. ${tension.reason} Similarity ${tension.score}. This is a heuristic; a human must judge it.`,
          relatedType: "implementation",
          relatedId: id,
        });
        if (flag) flags.push(flag);
      }

      for (const repeat of repeats) {
        const flag = createSystemFlag(this.ctx, {
          projectId: issue.projectId,
          issueId: issue.id,
          kind: "duplicate_failed_approach",
          severity: "advisory",
          summary: `Implementation resembles a previously failed approach: “${repeat.failure.title}”`,
          detail: `Previously failed approach: “${repeat.failure.approach}”. Why it failed: ${repeat.failure.whyFailed}. Similarity ${repeat.score.toFixed(2)}. Require new evidence if this is intentional.`,
          relatedType: "implementation",
          relatedId: id,
        });
        if (flag) flags.push(flag);
      }

      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "implementation.recorded",
        summary: `Implementation ${claimStatus.replace(/_/g, " ")}: ${summary}`,
        entityType: "implementation",
        entityId: id,
        after: {
          summary,
          claimStatus,
          changedScope,
          commitReference,
          agentRunId: input.agentRunId ?? null,
          authorized: Boolean(authorization),
          authorizationId: authorization?.id ?? null,
          flagsRaised: flags.map((flag) => flag.kind),
        },
      });

      const row = this.ctx.db.prepare("SELECT * FROM implementations WHERE id = ?").get<ImplementationRow>(id);
      if (!row) throw new NotFoundError("Implementation was not persisted.");
      return { implementation: toImplementation(row), flags };
    });
  }

  listForIssue(issueId: string): Implementation[] {
    requireIssue(this.ctx, issueId);
    return this.ctx.db
      .prepare("SELECT * FROM implementations WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?")
      .all<ImplementationRow>(issueId, limitOf(undefined, 100, 500))
      .map(toImplementation);
  }

  latest(issueId: string): Implementation | null {
    const row = this.ctx.db
      .prepare("SELECT * FROM implementations WHERE issue_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1")
      .get<ImplementationRow>(issueId);
    return row ? toImplementation(row) : null;
  }

  private activeImplementationAuthorization(issueId: string) {
    const now = this.ctx.now();
    return this.ctx.db
      .prepare(
        "SELECT * FROM authorizations WHERE issue_id = ? AND scope = 'implementation' AND status = 'active' ORDER BY granted_at DESC",
      )
      .all<AuthorizationRow>(issueId)
      .map((row) => ({
        id: row.id,
        permitted: row.permitted_actions,
        expiresAt: row.expires_at,
      }))
      .find((candidate) => !candidate.expiresAt || candidate.expiresAt > now);
  }
}
