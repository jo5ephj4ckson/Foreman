import { newId } from "@/domain/id";
import {
  ISSUE_KINDS,
  ISSUE_STATES,
  SEVERITIES,
  type Actor,
  type Authorization,
  type Issue,
  type IssueKind,
  type IssueState,
  type IssueTransition,
  type Severity,
  type GuardSummaryItem,
} from "@/domain/types";
import { AuthorizationError, ConflictError, InvalidTransitionError, NotFoundError, ValidationError } from "@/domain/errors";
import {
  allGuardsPass,
  evaluateGuards,
  type GuardCheck,
  type GuardId,
  type WorkflowSnapshot,
} from "@/domain/workflow/guards";
import {
  actorMayTransition,
  findTransition,
  resolveTransitionTarget,
  transitionsFrom,
  type TransitionDefinition,
} from "@/domain/workflow/transitions";
import { isAuthorizationActive } from "@/domain/authorization/policy";
import {
  toAuthorization,
  toDecision,
  toFinding,
  toFlag,
  toImplementation,
  toIssue,
  toRun,
  toTransition,
  toVerification,
  type AuthorizationRow,
  type DecisionRow,
  type FindingRow,
  type FlagRow,
  type ImplementationRow,
  type IssueRow,
  type RunRow,
  type TransitionRow,
  type VerificationRow,
} from "@/db/mappers";
import {
  limitOf,
  recordActivity,
  requireEnum,
  requireHuman,
  requireIssue,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";

export interface CreateIssueInput {
  projectId: string;
  title: string;
  problemStatement: string;
  observationId?: string | null;
  issueKind?: IssueKind;
  severity?: Severity;
  expectedBehavior?: string | null;
  knownExceptions?: string | null;
  requiredInvestigation?: string | null;
  requiresHumanVerification?: boolean;
  createdFromInterpretationId?: string | null;
}

export interface IssueFilters {
  projectId?: string;
  states?: IssueState[];
  search?: string;
  limit?: number;
}

export interface AvailableTransition {
  id: string;
  label: string;
  guidance: string;
  to: IssueState;
  tone: TransitionDefinition["tone"];
  requiresReason: boolean;
  allowed: boolean;
  blockers: string[];
}

export class IssuesService {
  constructor(private readonly ctx: ServiceContext) {}

  create(actor: Actor, input: CreateIssueInput): Issue {
    requireHuman(actor, "Creating an issue");
    requireProject(this.ctx, input.projectId);
    const title = requireText(input.title, "Issue title", { min: 5, max: 200 });
    const problemStatement = requireText(input.problemStatement, "Problem statement", { min: 5, max: 10000 });
    const issueKind = input.issueKind ?? "defect";
    requireEnum(issueKind, ISSUE_KINDS, "Issue kind");
    const severity = input.severity ?? "medium";
    requireEnum(severity, SEVERITIES, "Severity");

    if (input.observationId) {
      const observation = this.ctx.db
        .prepare("SELECT project_id, issue_id FROM observations WHERE id = ?")
        .get<{ project_id: string; issue_id: string | null }>(input.observationId);
      if (!observation) throw new NotFoundError("Observation not found.");
      if (observation.project_id !== input.projectId) {
        throw new NotFoundError("Observation does not belong to this project.");
      }
      if (observation.issue_id) {
        throw new ConflictError("This observation is already linked to an issue.");
      }
    }

    const id = newId();
    const now = this.ctx.now();
    const requiresHumanVerification = input.requiresHumanVerification ?? true;

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO issues (
            id, project_id, observation_id, title, issue_kind, state, state_entered_at,
            severity, problem_statement, expected_behavior, known_exceptions,
            required_investigation, requires_human_verification,
            human_verification_waived_by_decision_id, blocked_reason, blocked_from_state,
            created_by_type, created_by_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'CAPTURED', ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          input.observationId ?? null,
          title,
          issueKind,
          now,
          severity,
          problemStatement,
          input.expectedBehavior ?? null,
          input.knownExceptions ?? null,
          input.requiredInvestigation ?? null,
          requiresHumanVerification ? 1 : 0,
          actor.type,
          actor.id,
          now,
          now,
        );

      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: id,
        actor,
        action: "issue.created",
        summary: `Issue captured: ${title}`,
        entityType: "issue",
        entityId: id,
        after: {
          title,
          issueKind,
          severity,
          state: "CAPTURED",
          observationId: input.observationId ?? null,
          requiresHumanVerification,
        },
      });

      return this.get(id);
    });
  }

  get(issueId: string): Issue {
    return requireIssue(this.ctx, issueId);
  }

  list(filters: IssueFilters = {}): Issue[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (filters.projectId) {
      clauses.push("project_id = ?");
      params.push(filters.projectId);
    }
    if (filters.states && filters.states.length > 0) {
      clauses.push(`state IN (${filters.states.map(() => "?").join(", ")})`);
      params.push(...filters.states);
    }
    if (filters.search) {
      clauses.push("(title LIKE ? OR problem_statement LIKE ?)");
      params.push(`%${filters.search}%`, `%${filters.search}%`);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    params.push(limitOf(filters.limit, 200, 1000));
    return this.ctx.db
      .prepare(`SELECT * FROM issues ${where} ORDER BY created_at DESC LIMIT ?`)
      .all<IssueRow>(...params)
      .map(toIssue);
  }

  stateCounts(projectId?: string): Record<IssueState, number> {
    const rows = projectId
      ? this.ctx.db
          .prepare("SELECT state, COUNT(*) AS count FROM issues WHERE project_id = ? GROUP BY state")
          .all<{ state: string; count: number }>(projectId)
      : this.ctx.db
          .prepare("SELECT state, COUNT(*) AS count FROM issues GROUP BY state")
          .all<{ state: string; count: number }>();
    const counts = Object.fromEntries(ISSUE_STATES.map((state) => [state, 0])) as Record<IssueState, number>;
    for (const row of rows) {
      if (row.state in counts) counts[row.state as IssueState] = Number(row.count);
    }
    return counts;
  }

  history(issueId: string): IssueTransition[] {
    requireIssue(this.ctx, issueId);
    return this.ctx.db
      .prepare("SELECT * FROM issue_transitions WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC")
      .all<TransitionRow>(issueId)
      .map(toTransition);
  }

  /** Loads every input the workflow guards need, in one place. */
  loadSnapshot(issueOrId: Issue | string): WorkflowSnapshot {
    const issue = typeof issueOrId === "string" ? requireIssue(this.ctx, issueOrId) : issueOrId;
    const findings = this.ctx.db
      .prepare("SELECT * FROM findings WHERE issue_id = ? ORDER BY created_at ASC")
      .all<FindingRow>(issue.id)
      .map(toFinding);
    const decisions = this.ctx.db
      .prepare("SELECT * FROM decisions WHERE issue_id = ? ORDER BY created_at ASC")
      .all<DecisionRow>(issue.id)
      .map(toDecision);
    const authorizations = this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE issue_id = ? ORDER BY granted_at ASC")
      .all<AuthorizationRow>(issue.id)
      .map(toAuthorization);
    const implementations = this.ctx.db
      .prepare("SELECT * FROM implementations WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC")
      .all<ImplementationRow>(issue.id)
      .map(toImplementation);
    const verifications = this.ctx.db
      .prepare("SELECT * FROM verifications WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC")
      .all<VerificationRow>(issue.id)
      .map(toVerification);
    const openBlockingFlags = this.ctx.db
      .prepare(
        "SELECT * FROM contradiction_flags WHERE issue_id = ? AND status = 'open' AND severity = 'blocking' ORDER BY created_at ASC",
      )
      .all<FlagRow>(issue.id)
      .map(toFlag);
    const runs = this.ctx.db
      .prepare("SELECT * FROM agent_runs WHERE issue_id = ? ORDER BY created_at ASC")
      .all<RunRow>(issue.id)
      .map(toRun);

    return {
      issue,
      findings,
      decisions,
      authorizations,
      implementations,
      verifications,
      openBlockingFlags,
      runs,
      now: this.ctx.now(),
    };
  }

  /** Evaluates one named rule against current data. Used by UI copy and tests. */
  checkGuard(issueId: string, guard: GuardId): GuardCheck {
    const snapshot = this.loadSnapshot(issueId);
    const [check] = evaluateGuards([guard], snapshot);
    return check;
  }

  availableTransitions(actorType: Actor["type"], issueId: string): AvailableTransition[] {
    const issue = requireIssue(this.ctx, issueId);
    const snapshot = this.loadSnapshot(issue);
    return transitionsFrom(issue.state).map((definition) => {
      const checks = evaluateGuards(definition.guards, snapshot);
      const actorAllowed = actorMayTransition(definition, actorType);
      const blockers = checks.filter((check) => !check.ok).map((check) => check.message);
      if (!actorAllowed) {
        blockers.push(`Only ${definition.actorTypes.join("/")} actors may perform this transition.`);
      }
      return {
        id: definition.id,
        label: definition.label,
        guidance: definition.guidance,
        to: resolveTransitionTarget(definition, issue),
        tone: definition.tone,
        requiresReason: definition.requiresReason,
        allowed: actorAllowed && allGuardsPass(checks),
        blockers,
      };
    });
  }

  transition(
    actor: Actor,
    input: { issueId: string; transitionId: string; reason?: string | null },
  ): { issue: Issue; transition: IssueTransition; checks: GuardCheck[] } {
    const issue = requireIssue(this.ctx, input.issueId);
    const definition = transitionsFrom(issue.state).find((candidate) => candidate.id === input.transitionId);
    if (!definition) {
      throw new InvalidTransitionError(
        `Transition “${input.transitionId}” is not allowed from ${issue.state}.`,
      );
    }

    const reason = input.reason ? requireText(input.reason, "Transition reason", { min: 5, max: 2000 }) : null;
    if (definition.requiresReason && !reason) {
      throw new ValidationError(`Transition “${definition.label}” requires a reason.`);
    }

    const snapshot = this.loadSnapshot(issue);
    const checks = evaluateGuards(definition.guards, snapshot);
    const actorAllowed = actorMayTransition(definition, actor.type);
    const blockers = checks.filter((check) => !check.ok).map((check) => check.message);
    if (!actorAllowed) blockers.push(`Only ${definition.actorTypes.join("/")} actors may perform this transition.`);

    if (!actorAllowed || !allGuardsPass(checks)) {
      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "issue.transition_denied",
        summary: `Transition “${definition.label}” refused: ${blockers.join(" ")}`,
        entityType: "issue",
        entityId: issue.id,
        before: { state: issue.state },
        metadata: { transitionId: definition.id, blockers },
      });
      throw new InvalidTransitionError(
        `Transition “${definition.label}” is blocked: ${blockers.join(" ")}`,
        blockers,
        { issueId: issue.id, transitionId: definition.id },
      );
    }

    const target = resolveTransitionTarget(definition, issue);
    const now = this.ctx.now();
    const authorizationId = this.relevantAuthorizationId(snapshot, target);
    const transitionId = newId();
    const guardSummary: GuardSummaryItem[] = checks.map((check) => ({
      guard: check.guard,
      ok: check.ok,
      message: check.message,
    }));

    return this.ctx.db.transaction(() => {
      const blocking = target === "BLOCKED";
      this.ctx.db
        .prepare(
          `UPDATE issues SET state = ?, state_entered_at = ?, updated_at = ?,
           blocked_reason = ?, blocked_from_state = ? WHERE id = ?`,
        )
        .run(
          target,
          now,
          now,
          blocking ? reason : null,
          blocking ? issue.state : null,
          issue.id,
        );

      this.ctx.db
        .prepare(
          `INSERT INTO issue_transitions (
            id, project_id, issue_id, from_state, to_state, actor_type, actor_id,
            reason, authorization_id, guard_summary, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          transitionId,
          issue.projectId,
          issue.id,
          issue.state,
          target,
          actor.type,
          actor.id,
          reason,
          authorizationId,
          JSON.stringify(guardSummary),
          now,
        );

      // Acceptance, rejection, failure and cancellation close the issue's active
      // authority. Reopened work therefore needs a fresh human grant instead of
      // silently reusing a grant from the previous attempt.
      if (["ACCEPTED", "VERIFIED", "REJECTED", "CANCELLED", "FAILED"].includes(target)) {
        const active = snapshot.authorizations.filter((authorization) =>
          isAuthorizationActive(authorization, snapshot.now),
        );
        if (active.length > 0) {
          const close = this.ctx.db.prepare(
            "UPDATE authorizations SET status = 'revoked', revoked_at = ?, revoked_reason = ? WHERE id = ? AND status = 'active'",
          );
          for (const authorization of active) {
            close.run(now, `Closed automatically when the issue entered ${target}.`, authorization.id);
          }
          recordActivity(this.ctx, {
            projectId: issue.projectId,
            issueId: issue.id,
            actor,
            action: "authorization.auto_closed",
            summary: `${active.length} active authorization${active.length === 1 ? "" : "s"} closed because the issue entered ${target}.`,
            entityType: "issue",
            entityId: issue.id,
            before: { activeAuthorizationIds: active.map((authorization) => authorization.id) },
            after: { status: "revoked", reason: target },
          });
        }
      }

      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "issue.state_changed",
        summary: `${issue.state} → ${target}${reason ? `: ${reason}` : ""}`,
        entityType: "issue",
        entityId: issue.id,
        before: { state: issue.state },
        after: { state: target, stateEnteredAt: now },
        metadata: {
          transitionId: transitionId,
          definitionId: definition.id,
          reason,
          authorizationId,
          guards: guardSummary,
        },
      });

      const updated = this.get(issue.id);
      const transitionRow = this.ctx.db
        .prepare("SELECT * FROM issue_transitions WHERE id = ?")
        .get<TransitionRow>(transitionId);
      if (!transitionRow) throw new NotFoundError("Transition was not persisted.");
      return { issue: updated, transition: toTransition(transitionRow), checks };
    });
  }

  /** Records an accepted waiver so a human can accept without personal verification. */
  waiveHumanVerification(
    actor: Actor,
    input: { issueId: string; decisionId: string; reason: string },
  ): Issue {
    requireHuman(actor, "Waiving human verification");
    const issue = requireIssue(this.ctx, input.issueId);
    const note = requireText(input.reason, "Waiver reason", { min: 10, max: 2000 });
    const decision = this.ctx.db
      .prepare("SELECT id, project_id, issue_id, status, title FROM decisions WHERE id = ?")
      .get<{ id: string; project_id: string; issue_id: string | null; status: string; title: string }>(
        input.decisionId,
      );
    if (!decision) throw new NotFoundError("Decision not found.");
    if (decision.project_id !== issue.projectId) throw new NotFoundError("Decision is from another project.");
    if (decision.issue_id !== issue.id) {
      throw new ValidationError("The waiver decision must be linked to this issue.");
    }
    if (decision.status !== "accepted") {
      throw new AuthorizationError("The waiver decision must be accepted by a human.");
    }

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE issues SET human_verification_waived_by_decision_id = ?, updated_at = ? WHERE id = ?")
        .run(decision.id, this.ctx.now(), issue.id);
      recordActivity(this.ctx, {
        projectId: issue.projectId,
        issueId: issue.id,
        actor,
        action: "issue.human_verification_waived",
        summary: `Human verification waived by decision “${decision.title}”: ${note}`,
        entityType: "issue",
        entityId: issue.id,
        before: { humanVerificationWaivedByDecisionId: issue.humanVerificationWaivedByDecisionId },
        after: { humanVerificationWaivedByDecisionId: decision.id },
        metadata: { reason: note },
      });
      return this.get(issue.id);
    });
  }

  private relevantAuthorizationId(snapshot: WorkflowSnapshot, target: IssueState): string | null {
    const active = snapshot.authorizations.filter((authorization) =>
      isAuthorizationActive(authorization, snapshot.now),
    );
    const find = (scopes: Authorization["scope"][]) => active.find((authorization) => scopes.includes(authorization.scope));
    if (target === "INVESTIGATING") {
      return find(["investigation", "research"])?.id ?? null;
    }
    if (target === "AUTHORIZED" || target === "IMPLEMENTING") {
      return find(["implementation"])?.id ?? null;
    }
    return null;
  }
}

/* Type-only helpers exported for dashboard/UI code that groups by state. */

