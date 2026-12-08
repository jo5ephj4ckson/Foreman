import { newId } from "@/domain/id";
import {
  AGENT_CLAIMS,
  AUTHORIZED_ACTIONS,
  RUN_KINDS,
  type Actor,
  type Agent,
  type AgentClaim,
  type AgentRun,
  type AgentRunKind,
  type AuthorizedAction,
  type ContextPackageSection,
  type Finding,
  type Observation,
  type TaskPackage,
} from "@/domain/types";
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from "@/domain/errors";
import {
  DISPATCH_STATES_FOR_RUN_KIND,
  RUN_KIND_PURPOSE,
  SCOPES_FOR_RUN_KIND,
  STATES_FOR_RUN_KIND,
} from "@/domain/authorization/scopes";
import {
  assertAuthorizationActive,
  isAuthorizationActive,
  missingAuthorizedActions,
  scopeCoversRunKind,
} from "@/domain/authorization/policy";
import { buildContextPackage } from "@/domain/context-package";
import { getProvider } from "@/agents/providers";
import {
  toAuthorization,
  toDecision,
  toFailedApproach,
  toFinding,
  toKnowledge,
  toObservation,
  toRun,
  toTaskPackage,
  type AuthorizationRow,
  type DecisionRow,
  type FailedApproachRow,
  type FindingRow,
  type KnowledgeRow,
  type ObservationRow,
  type RunRow,
  type TaskPackageRow,
} from "@/db/mappers";
import {
  enumList,
  limitOf,
  optionalText,
  recordActivity,
  requireEnum,
  requireHuman,
  requireIssue,
  requireProject,
  requireText,
  stringList,
  type ServiceContext,
} from "@/services/context";
import { createSystemFlag } from "@/services/contradictions";
import type { AgentsService } from "@/services/agents";
import type { FindingsService } from "@/services/findings";
import { toConstraint, type ConstraintRow } from "@/db/mappers";
import type { ContradictionFlag } from "@/domain/types";

export const REQUIRED_RUN_ACTIONS: Record<AgentRunKind, AuthorizedAction[]> = {
  investigation: ["read_project_data", "read_files"],
  research: ["read_project_data", "network_read"],
  implementation: ["read_project_data", "read_files", "modify_files"],
  verification: ["read_project_data", "read_files", "run_tests"],
  review: ["read_project_data", "read_files"],
};

export interface PrepareRunInput {
  issueId: string;
  agentId: string;
  runKind: AgentRunKind;
  purpose?: string | null;
  authorizationId?: string | null;
}

export interface ResultFindingInput {
  title: string;
  statement: string;
  kind?: Finding["kind"];
  provenance?: "agent_discovered" | "agent_inferred";
  confidence?: Finding["confidence"];
  evidence?: string | null;
  contradictsFindingId?: string | null;
}

export interface RecordRunResultInput {
  claim: AgentClaim;
  claimSummary: string;
  rawResult?: string | null;
  reportedActions?: AuthorizedAction[];
  reportedChanges?: string[];
  findings?: ResultFindingInput[];
  tokenUsage?: { input?: number; output?: number; total?: number } | null;
  costUsd?: number | null;
  errorText?: string | null;
}

function optionalVerbatim(value: unknown, field: string, max = 100000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ValidationError(`${field} must be text.`);
  if (value.trim().length === 0) return null;
  if (value.length > max) throw new ValidationError(`${field} must be at most ${max} characters.`);
  return value;
}

function parseTokenUsage(
  value: RecordRunResultInput["tokenUsage"],
): AgentRun["tokenUsage"] {
  if (!value) return null;
  const result: { input?: number; output?: number; total?: number } = {};
  for (const key of ["input", "output", "total"] as const) {
    const candidate = value[key];
    if (candidate === undefined) continue;
    if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 0) {
      throw new ValidationError(`Token usage “${key}” must be a non-negative number.`);
    }
    result[key] = Math.trunc(candidate);
  }
  return Object.keys(result).length > 0 ? result : null;
}

/**
 * Prepares and records delegated runs.
 *
 * A run cannot be prepared without a matching, active authorization, and what
 * the agent reports is checked against that authorization rather than trusted.
 * Recording a result never changes the issue state: a human decides what a claim
 * means for the workflow.
 */
export class AgentRunsService {
  constructor(
    private readonly ctx: ServiceContext,
    private readonly agents: AgentsService,
    private readonly findings: FindingsService,
  ) {}

  prepare(actor: Actor, input: PrepareRunInput): { run: AgentRun; taskPackage: TaskPackage } {
    requireHuman(actor, "Delegating work to an agent");
    const issue = requireIssue(this.ctx, input.issueId);
    const runKind = requireEnum(input.runKind, RUN_KINDS, "Run kind");
    const agent = this.agents.get(input.agentId);
    if (!agent.enabled) throw new ValidationError(`Agent “${agent.name}” is disabled.`);
    const provider = getProvider(agent.providerKey);
    if (!provider) throw new ValidationError(`Provider “${agent.providerKey}” is not available.`);
    if (!provider.supports(runKind)) {
      throw new ValidationError(`Provider “${provider.label}” cannot run ${runKind} work.`);
    }

    const allowedStates = STATES_FOR_RUN_KIND[runKind];
    if (!allowedStates.includes(issue.state)) {
      throw new ConflictError(
        `A ${runKind} run cannot be prepared while the issue is ${issue.state}. Allowed states: ${allowedStates.join(", ")}.`,
      );
    }

    const authorization = this.resolveAuthorization(input, issue.id, runKind);
    const now = this.ctx.now();
    assertAuthorizationActive(authorization, now);
    if (!scopeCoversRunKind(authorization, runKind)) {
      throw new AuthorizationError(
        `The ${authorization.scope} authorization cannot cover a ${runKind} run.`,
        { authorizationId: authorization.id, runKind, scope: authorization.scope },
      );
    }
    const requestedActions = REQUIRED_RUN_ACTIONS[runKind];
    const missing = missingAuthorizedActions(authorization, requestedActions);
    if (missing.length > 0) {
      throw new AuthorizationError(
        `The authorization does not permit the actions this run requires: ${missing.join(", ")}. Grant them explicitly or narrow the run.`,
        { authorizationId: authorization.id, missing, requestedActions },
      );
    }

    const project = requireProject(this.ctx, issue.projectId);
    const observation = issue.observationId ? this.loadObservation(issue.observationId) : null;
    const constraints = this.ctx.db
      .prepare("SELECT * FROM project_constraints WHERE project_id = ? AND status = 'active' ORDER BY created_at ASC")
      .all<ConstraintRow>(issue.projectId)
      .map(toConstraint);
    const knowledge = this.ctx.db
      .prepare(
        "SELECT * FROM knowledge_entries WHERE project_id = ? ORDER BY created_at DESC LIMIT 200",
      )
      .all<KnowledgeRow>(issue.projectId)
      .map(toKnowledge);
    const findings = this.ctx.db
      .prepare("SELECT * FROM findings WHERE issue_id = ? AND status = 'active' ORDER BY created_at ASC")
      .all<FindingRow>(issue.id)
      .map(toFinding);
    const failedApproaches = this.ctx.db
      .prepare("SELECT * FROM failed_approaches WHERE project_id = ? ORDER BY created_at DESC LIMIT 25")
      .all<FailedApproachRow>(issue.projectId)
      .map(toFailedApproach);
    // Load all decisions for this issue and for the project as a whole. The
    // context builder includes accepted decisions and warns about rejected ones,
    // so a future agent does not re-propose a direction the owner rejected.
    const decisions = this.ctx.db
      .prepare(
        "SELECT * FROM decisions WHERE project_id = ? AND (issue_id = ? OR issue_id IS NULL) ORDER BY created_at ASC LIMIT 200",
      )
      .all<DecisionRow>(issue.projectId, issue.id)
      .map(toDecision);

    const built = buildContextPackage({
      project,
      issue,
      observation,
      constraints,
      knowledge,
      findings,
      failedApproaches,
      decisions,
      authorization,
    });

    if (knowledge.length >= 200) {
      built.excluded.push(
        "Project knowledge was limited to the 200 most recent entries; older active entries are not in this package.",
      );
    }
    if (failedApproaches.length >= 25) {
      built.excluded.push(
        "Failed approaches were limited to the 25 most recent entries; older ones are not in this package.",
      );
    }
    if (decisions.length >= 200) {
      built.excluded.push(
        "Decisions were limited to the 200 oldest matching entries; newer decisions may be missing.",
      );
    }

    const prepared = provider.prepare({
      projectName: project.name,
      projectMission: project.mission,
      issueTitle: issue.title,
      issueId: issue.id,
      runKind,
      scope: authorization.scope,
      permittedActions: authorization.permittedActions,
      excludedActions: authorization.excludedActions,
      agentName: agent.name,
      agentRole: agent.role,
      contextText: built.renderedText,
    });

    const purpose = optionalText(input.purpose, "Run purpose", 1000) ?? RUN_KIND_PURPOSE[runKind];
    const runId = newId();
    const packageId = newId();
    const nowIso = now;

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO agent_runs (
            id, project_id, issue_id, agent_id, run_kind, status, authorization_id,
            task_package_id, instructions, context_text, requested_actions, reported_actions,
            agent_claim, claim_summary, raw_result, reported_changes, token_usage, cost_usd,
            simulated, error_text, human_feedback, dispatched_at, completed_at,
            created_by_type, created_by_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'prepared', ?, NULL, ?, ?, ?, '[]', NULL, NULL, NULL, '[]',
                    NULL, NULL, ?, NULL, NULL, NULL, NULL, ?, ?, ?, ?)`,
        )
        .run(
          runId,
          issue.projectId,
          issue.id,
          agent.id,
          runKind,
          authorization.id,
          prepared.instructions,
          built.renderedText,
          JSON.stringify(requestedActions),
          provider.simulated ? 1 : 0,
          actor.type,
          actor.id,
          nowIso,
          nowIso,
        );

      const sections: ContextPackageSection[] = built.sections;
      this.ctx.db
        .prepare(
          `INSERT INTO task_packages (
            id, project_id, issue_id, agent_run_id, purpose, instructions, sections,
            rendered_text, token_estimate, item_count, authorization_id, excluded, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          packageId,
          issue.projectId,
          issue.id,
          runId,
          purpose,
          prepared.instructions,
          JSON.stringify(sections),
          built.renderedText,
          built.tokenEstimate,
          built.itemCount,
          authorization.id,
          JSON.stringify([...built.excluded, ...prepared.notes]),
          nowIso,
        );

      this.ctx.db
        .prepare("UPDATE agent_runs SET task_package_id = ? WHERE id = ?")
        .run(packageId, runId);

      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "agent_run.prepared",
        summary: `Prepared ${runKind} run for ${agent.name} under ${authorization.scope} authorization.`,
        entityType: "agent_run",
        entityId: runId,
        after: {
          runId,
          agentId: agent.id,
          agentName: agent.name,
          providerKey: provider.key,
          runKind,
          simulated: provider.simulated,
          authorizationId: authorization.id,
          taskPackageId: packageId,
          itemCount: built.itemCount,
          tokenEstimate: built.tokenEstimate,
          excluded: built.excluded,
        },
      });

      return { run: this.get(runId), taskPackage: this.getPackage(packageId) };
    });
  }

  dispatch(actor: Actor, runId: string): AgentRun {
    requireHuman(actor, "Dispatching an agent run");
    const run = this.get(runId);
    if (run.status !== "prepared") {
      throw new ConflictError(`A ${run.status} run cannot be dispatched.`);
    }
    const issue = requireIssue(this.ctx, run.issueId);
    if (!DISPATCH_STATES_FOR_RUN_KIND[run.runKind].includes(issue.state)) {
      throw new ConflictError(
        `A ${run.runKind} run cannot be dispatched while the issue is ${issue.state}.`,
      );
    }
    if (run.authorizationId) {
      const authorization = this.loadAuthorization(run.authorizationId);
      assertAuthorizationActive(authorization, this.ctx.now());
    } else {
      throw new AuthorizationError("This run has no authorization and cannot be dispatched.");
    }

    const now = this.ctx.now();
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE agent_runs SET status = 'dispatched', dispatched_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, runId);
      recordActivity(this.ctx, {
        projectId: run.projectId,
        issueId: run.issueId,
        actor,
        action: "agent_run.dispatched",
        summary: `Dispatched ${run.runKind} run to agent ${run.agentId}.`,
        entityType: "agent_run",
        entityId: runId,
        before: { status: run.status },
        after: { status: "dispatched", dispatchedAt: now },
      });
    });

    return this.get(runId);
  }

  recordResult(
    actor: Actor,
    runId: string,
    input: RecordRunResultInput,
  ): { run: AgentRun; findings: Finding[]; flags: ContradictionFlag[] } {
    requireHuman(actor, "Recording an agent result");
    const run = this.get(runId);
    if (run.status !== "dispatched") {
      throw new ConflictError(
        `Results can only be recorded for a dispatched run (current status: ${run.status}).`,
      );
    }
    const claim = requireEnum(input.claim, AGENT_CLAIMS, "Agent claim");
    const claimSummary = requireText(input.claimSummary, "Claim summary", { min: 5, max: 5000 });
    const rawResult = optionalVerbatim(input.rawResult, "Raw agent result");
    const reportedActions = enumList(input.reportedActions, AUTHORIZED_ACTIONS, "Reported actions");
    const reportedChanges = stringList(input.reportedChanges);
    const tokenUsage = parseTokenUsage(input.tokenUsage);
    const costUsd = input.costUsd ?? null;
    if (costUsd !== null && (typeof costUsd !== "number" || !Number.isFinite(costUsd) || costUsd < 0)) {
      throw new ValidationError("Cost must be a non-negative number.");
    }
    const errorText = optionalText(input.errorText, "Error text", 5000);
    const agent = this.agents.get(run.agentId);
    const agentActor: Actor = { type: "agent", id: agent.id, label: agent.name };
    const authorization = run.authorizationId ? this.loadAuthorization(run.authorizationId) : null;
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      const flags: ContradictionFlag[] = [];
      if (authorization) {
        const missing = missingAuthorizedActions(authorization, reportedActions);
        if (missing.length > 0) {
          const flag = createSystemFlag(this.ctx, {
            projectId: run.projectId,
            issueId: run.issueId,
            kind: "scope_exceeded",
            severity: "blocking",
            summary: `Agent reported actions outside its authorization: ${missing.join(", ")}`,
            detail: `Run ${run.id} reported: ${reportedActions.join(", ") || "none"}. Authorization ${
              authorization.id
            } (${authorization.scope}) permitted: ${authorization.permittedActions.join(", ")}. Excluded: ${
              authorization.excludedActions.join(", ") || "none"
            }. A human must review what actually happened.`,
            relatedType: "agent_run",
            relatedId: run.id,
          });
          if (flag) flags.push(flag);
        }
        if (!isAuthorizationActive(authorization, now)) {
          const flag = createSystemFlag(this.ctx, {
            projectId: run.projectId,
            issueId: run.issueId,
            kind: "scope_exceeded",
            severity: "advisory",
            summary: "Authorization was no longer active when the agent result was recorded",
            detail: `Authorization ${authorization.id} is ${authorization.status}. The run was prepared under that grant; review whether the work stayed inside it.`,
            relatedType: "agent_run",
            relatedId: run.id,
          });
          if (flag) flags.push(flag);
        }
      }

      if (claim === "succeeded" && run.runKind === "implementation" && reportedChanges.length === 0) {
        const flag = createSystemFlag(this.ctx, {
          projectId: run.projectId,
          issueId: run.issueId,
          kind: "unverified_assertion",
          severity: "advisory",
          summary: "Implementation run claims success but reports no changes",
          detail: "The agent's claim is not evidence. Ask for the changed files or verify the work independently.",
          relatedType: "agent_run",
          relatedId: run.id,
        });
        if (flag) flags.push(flag);
      }

      this.ctx.db
        .prepare(
          `UPDATE agent_runs SET status = 'result_recorded', agent_claim = ?, claim_summary = ?,
           raw_result = ?, reported_actions = ?, reported_changes = ?, token_usage = ?,
           cost_usd = ?, error_text = ?, completed_at = ?, updated_at = ? WHERE id = ?`,
        )
        .run(
          claim,
          claimSummary,
          rawResult,
          JSON.stringify(reportedActions),
          JSON.stringify(reportedChanges),
          tokenUsage ? JSON.stringify(tokenUsage) : null,
          costUsd,
          errorText,
          now,
          now,
          runId,
        );

      const insertedFindings: Finding[] = [];
      for (const findingInput of input.findings ?? []) {
        insertedFindings.push(
          this.findings.add(agentActor, {
            issueId: run.issueId,
            title: findingInput.title,
            statement: findingInput.statement,
            kind: findingInput.kind,
            provenance: findingInput.provenance ?? "agent_discovered",
            confidence: findingInput.confidence,
            evidence: findingInput.evidence,
            agentRunId: run.id,
            contradictsFindingId: findingInput.contradictsFindingId,
          }),
        );
      }

      recordActivity(this.ctx, {
        projectId: run.projectId,
        issueId: run.issueId,
        actor,
        action: "agent_run.result_recorded",
        summary: `Agent result recorded (claim: ${claim}) for ${agent.name}. Claims are not verification.`,
        entityType: "agent_run",
        entityId: run.id,
        before: { status: run.status },
        after: {
          status: "result_recorded",
          claim,
          claimSummary,
          reportedActions,
          reportedChanges,
          findings: insertedFindings.map((finding) => finding.id),
          simulated: run.simulated,
          tokenUsage,
          costUsd,
        },
      });

      return {
        run: this.get(runId),
        findings: insertedFindings,
        flags,
      };
    });
  }

  recordFailure(actor: Actor, runId: string, error: string): AgentRun {
    requireHuman(actor, "Recording an agent run failure");
    const run = this.get(runId);
    if (run.status === "result_recorded" || run.status === "cancelled") {
      throw new ConflictError(`A ${run.status} run cannot be marked failed.`);
    }
    const errorText = requireText(error, "Failure detail", { min: 3, max: 5000 });
    const now = this.ctx.now();
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          "UPDATE agent_runs SET status = 'failed', error_text = ?, completed_at = ?, updated_at = ? WHERE id = ?",
        )
        .run(errorText, now, now, runId);
      recordActivity(this.ctx, {
        projectId: run.projectId,
        issueId: run.issueId,
        actor,
        action: "agent_run.failed",
        summary: `Agent run failed: ${errorText}`,
        entityType: "agent_run",
        entityId: runId,
        before: { status: run.status },
        after: { status: "failed", errorText },
      });
    });
    return this.get(runId);
  }

  cancel(actor: Actor, runId: string, reason: string): AgentRun {
    requireHuman(actor, "Cancelling an agent run");
    const run = this.get(runId);
    if (run.status === "result_recorded" || run.status === "failed" || run.status === "cancelled") {
      throw new ConflictError(`A ${run.status} run cannot be cancelled.`);
    }
    const note = requireText(reason, "Cancellation reason", { min: 3, max: 2000 });
    const now = this.ctx.now();
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE agent_runs SET status = 'cancelled', completed_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, runId);
      recordActivity(this.ctx, {
        projectId: run.projectId,
        issueId: run.issueId,
        actor,
        action: "agent_run.cancelled",
        summary: `Agent run cancelled: ${note}`,
        entityType: "agent_run",
        entityId: runId,
        before: { status: run.status },
        after: { status: "cancelled", reason: note },
      });
    });
    return this.get(runId);
  }

  addHumanFeedback(actor: Actor, runId: string, feedback: string): AgentRun {
    requireHuman(actor, "Adding human feedback to a run");
    const run = this.get(runId);
    const note = requireText(feedback, "Feedback", { min: 3, max: 5000 });
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE agent_runs SET human_feedback = ?, updated_at = ? WHERE id = ?")
        .run(note, this.ctx.now(), runId);
      recordActivity(this.ctx, {
        projectId: run.projectId,
        issueId: run.issueId,
        actor,
        action: "agent_run.feedback",
        summary: `Human feedback recorded on agent run: ${note}`,
        entityType: "agent_run",
        entityId: runId,
        before: { humanFeedback: run.humanFeedback },
        after: { humanFeedback: note },
      });
    });
    return this.get(runId);
  }

  get(runId: string): AgentRun {
    const row = this.ctx.db.prepare("SELECT * FROM agent_runs WHERE id = ?").get<RunRow>(runId);
    if (!row) throw new NotFoundError(`Agent run ${runId} was not found.`);
    return toRun(row);
  }

  getPackage(packageId: string): TaskPackage {
    const row = this.ctx.db.prepare("SELECT * FROM task_packages WHERE id = ?").get<TaskPackageRow>(packageId);
    if (!row) throw new NotFoundError(`Task package ${packageId} was not found.`);
    return toTaskPackage(row);
  }

  detail(runId: string): { run: AgentRun; agent: Agent; taskPackage: TaskPackage | null } {
    const run = this.get(runId);
    const agent = this.agents.get(run.agentId);
    const taskPackage = run.taskPackageId ? this.getPackage(run.taskPackageId) : null;
    return { run, agent, taskPackage };
  }

  listForIssue(issueId: string): AgentRun[] {
    requireIssue(this.ctx, issueId);
    return this.ctx.db
      .prepare("SELECT * FROM agent_runs WHERE issue_id = ? ORDER BY created_at ASC LIMIT ?")
      .all<RunRow>(issueId, limitOf(undefined, 100, 500))
      .map(toRun);
  }

  listRecent(projectId: string | undefined, limit?: number): AgentRun[] {
    if (projectId) {
      return this.ctx.db
        .prepare("SELECT * FROM agent_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
        .all<RunRow>(projectId, limitOf(limit, 25, 200))
        .map(toRun);
    }
    return this.ctx.db
      .prepare("SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT ?")
      .all<RunRow>(limitOf(limit, 25, 200))
      .map(toRun);
  }

  private resolveAuthorization(
    input: PrepareRunInput,
    issueId: string,
    runKind: AgentRunKind,
  ) {
    if (input.authorizationId) {
      const authorization = this.loadAuthorization(input.authorizationId);
      if (authorization.issueId !== issueId) {
        throw new ValidationError("The authorization belongs to a different issue.");
      }
      return authorization;
    }
    const scopeCandidates = SCOPES_FOR_RUN_KIND[runKind];
    const now = this.ctx.now();
    const rows = this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE issue_id = ? ORDER BY granted_at DESC")
      .all<AuthorizationRow>(issueId)
      .map(toAuthorization);
    const matching = rows.find(
      (authorization) =>
        scopeCandidates.includes(authorization.scope) && isAuthorizationActive(authorization, now),
    );
    if (!matching) {
      throw new AuthorizationError(
        `An active ${scopeCandidates.join(" or ")} authorization is required to prepare a ${runKind} run.`,
        { issueId, runKind, requiredScopes: scopeCandidates },
      );
    }
    return matching;
  }

  private loadAuthorization(authorizationId: string) {
    const row = this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE id = ?")
      .get<AuthorizationRow>(authorizationId);
    if (!row) throw new NotFoundError(`Authorization ${authorizationId} was not found.`);
    return toAuthorization(row);
  }

  private loadObservation(observationId: string): Observation | null {
    const row = this.ctx.db
      .prepare("SELECT * FROM observations WHERE id = ?")
      .get<ObservationRow>(observationId);
    return row ? toObservation(row) : null;
  }
}
