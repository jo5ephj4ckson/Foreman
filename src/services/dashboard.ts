import type {
  ActivityEvent,
  AgentRun,
  Authorization,
  ContradictionFlag,
  HumanTask,
  Implementation,
  Issue,
  IssueState,
  Project,
  Verification,
} from "@/domain/types";
import { isAuthorizationActive } from "@/domain/authorization/policy";
import { activeAuthorizations } from "@/domain/workflow/guards";
import {
  toActivity,
  toAuthorization,
  toFlag,
  toHumanTask,
  toImplementation,
  toIssue,
  toProject,
  toRun,
  toVerification,
  type ActivityRow,
  type AuthorizationRow,
  type FlagRow,
  type HumanTaskRow,
  type ImplementationRow,
  type IssueRow,
  type ProjectRow,
  type RunRow,
  type VerificationRow,
} from "@/db/mappers";
import {
  limitOf,
  requireProject,
  type ServiceContext,
} from "@/services/context";

export interface AttentionItem {
  projectId: string;
  projectName: string;
  issueId: string;
  issueTitle: string;
  state: IssueState;
  reasons: string[];
  highPriority: boolean;
  since: string;
}

export interface ActiveRunView {
  runId: string;
  issueId: string;
  issueTitle: string;
  projectId: string;
  agentId: string;
  agentName: string;
  runKind: string;
  status: string;
  simulated: boolean;
  dispatchedAt: string | null;
  preparedAt: string;
}

export interface FailureView {
  label: string;
  detail: string;
  at: string;
  issueId: string | null;
  projectId: string;
}

export interface ProjectDashboardView {
  project: Project;
  counts: Record<IssueState, number>;
  attention: AttentionItem[];
  activeRuns: ActiveRunView[];
  blockingFlags: ContradictionFlag[];
  openHumanTasks: HumanTask[];
  awaitingAuthorization: Issue[];
  awaitingVerification: Issue[];
  blocked: Issue[];
  failed: Issue[];
  recentFailures: FailureView[];
  recentCompletions: Issue[];
  recentActivity: ActivityEvent[];
}

export interface DashboardTotals {
  projects: number;
  attention: number;
  activeRuns: number;
  awaitingVerification: number;
  blockingFlags: number;
  openHumanTasks: number;
}

export interface DashboardOverview {
  projects: ProjectDashboardView[];
  totals: DashboardTotals;
  attention: AttentionItem[];
  activeRuns: ActiveRunView[];
  activity: ActivityEvent[];
}

const FAILURE_WINDOW_DAYS = 30;
const COMPLETION_WINDOW_DAYS = 14;

/**
 * Computes the command-center view: what needs a human, what agents are doing,
 * and what is blocked or unverified. This is derived state, never stored.
 */
export class DashboardService {
  constructor(private readonly ctx: ServiceContext) {}

  overview(): DashboardOverview {
    const projects = this.ctx.db
      .prepare("SELECT * FROM projects WHERE status = 'active' ORDER BY created_at ASC")
      .all<ProjectRow>()
      .map(toProject);
    const views = projects.map((project) => this.project(project.id));
    const attention = views.flatMap((view) => view.attention).sort(compareAttention);
    const activeRuns = views.flatMap((view) => view.activeRuns).sort(sortRuns);
    const activity = this.ctx.db
      .prepare("SELECT * FROM activity_events ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all<ActivityRow>(limitOf(20, 20, 100))
      .map(toActivity);

    return {
      projects: views,
      totals: {
        projects: projects.length,
        attention: attention.length,
        activeRuns: activeRuns.filter((run) => run.status === "dispatched").length,
        awaitingVerification: views.reduce((count, view) => count + view.awaitingVerification.length, 0),
        blockingFlags: views.reduce((count, view) => count + view.blockingFlags.length, 0),
        openHumanTasks: views.reduce((count, view) => count + view.openHumanTasks.length, 0),
      },
      attention,
      activeRuns,
      activity,
    };
  }

  project(projectId: string): ProjectDashboardView {
    const project = requireProject(this.ctx, projectId);
    const issues = this.ctx.db
      .prepare("SELECT * FROM issues WHERE project_id = ? ORDER BY state_entered_at ASC")
      .all<IssueRow>(projectId)
      .map(toIssue);
    const flags = this.ctx.db
      .prepare("SELECT * FROM contradiction_flags WHERE project_id = ? AND status = 'open' ORDER BY created_at DESC")
      .all<FlagRow>(projectId)
      .map(toFlag);
    const authorizations = this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE project_id = ? ORDER BY granted_at DESC")
      .all<AuthorizationRow>(projectId)
      .map(toAuthorization)
      .filter((authorization) => isAuthorizationActive(authorization, this.ctx.now()));
    const acceptedDecisionIds = new Set(
      this.ctx.db
        .prepare("SELECT id FROM decisions WHERE project_id = ? AND status = 'accepted'")
        .all<{ id: string }>(projectId)
        .map((row) => row.id),
    );
    const runs = this.ctx.db
      .prepare("SELECT * FROM agent_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<RunRow>(projectId, limitOf(undefined, 200, 500))
      .map(toRun);
    const tasks = this.ctx.db
      .prepare("SELECT * FROM human_tasks WHERE project_id = ? AND status = 'open' ORDER BY created_at DESC")
      .all<HumanTaskRow>(projectId)
      .map(toHumanTask);
    const verifications = this.ctx.db
      .prepare("SELECT * FROM verifications WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all<VerificationRow>(projectId, limitOf(undefined, 300, 500))
      .map(toVerification);
    const implementations = this.ctx.db
      .prepare("SELECT * FROM implementations WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all<ImplementationRow>(projectId, limitOf(undefined, 200, 500))
      .map(toImplementation);
    const activity = this.ctx.db
      .prepare("SELECT * FROM activity_events WHERE project_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all<ActivityRow>(projectId, limitOf(8, 8, 50))
      .map(toActivity);
    const agentNames = new Map(
      this.ctx.db
        .prepare("SELECT id, name FROM agents")
        .all<{ id: string; name: string }>()
        .map((row) => [row.id, row.name]),
    );

    const counts = emptyStateCounts();
    for (const issue of issues) counts[issue.state] += 1;

    const attention: AttentionItem[] = [];
    const awaitingAuthorization: Issue[] = [];
    const awaitingVerification: Issue[] = [];

    const now = this.ctx.now();
    for (const issue of issues) {
      if (issue.state === "ACCEPTED" || issue.state === "CANCELLED") continue;
      const issueFlags = flags.filter((flag) => flag.issueId === issue.id);
      const issueRuns = runs.filter((run) => run.issueId === issue.id);
      const issueAuths = authorizations.filter((authorization) => authorization.issueId === issue.id);
      const issueVerifications = verifications.filter((verification) => verification.issueId === issue.id);
      const issueImplementations = implementations.filter((implementation) => implementation.issueId === issue.id);
      const waiverSatisfied = Boolean(
        issue.humanVerificationWaivedByDecisionId &&
          acceptedDecisionIds.has(issue.humanVerificationWaivedByDecisionId),
      );
      const reasons = this.attentionReasons(issue, {
        flags: issueFlags,
        authorizations: issueAuths,
        runs: issueRuns,
        verifications: issueVerifications,
        implementations: issueImplementations,
        waiverSatisfied,
      });

      if (
        issue.state === "AWAITING_DECISION" ||
        (issue.state === "AUTHORIZED" && !hasImplementationAuth(issueAuths, now)) ||
        (issue.state === "NEEDS_INVESTIGATION" && !hasInvestigationAuth(issueAuths, now))
      ) {
        awaitingAuthorization.push(issue);
      }
      if (issue.state === "AWAITING_VERIFICATION") awaitingVerification.push(issue);

      if (reasons.length === 0) continue;
      const blocking = issueFlags.some((flag) => flag.severity === "blocking");
      attention.push({
        projectId: project.id,
        projectName: project.name,
        issueId: issue.id,
        issueTitle: issue.title,
        state: issue.state,
        reasons,
        highPriority:
          blocking ||
          issue.state === "BLOCKED" ||
          issue.state === "FAILED" ||
          issueVerifications.some((verification) => verification.result === "failed"),
        since: issue.stateEnteredAt,
      });
    }

    const activeRuns: ActiveRunView[] = runs
      .filter((run) => run.status === "dispatched" || run.status === "prepared")
      .map((run) => {
        const issue = issues.find((candidate) => candidate.id === run.issueId);
        return {
          runId: run.id,
          issueId: run.issueId,
          issueTitle: issue?.title ?? "(unknown issue)",
          projectId: project.id,
          agentId: run.agentId,
          agentName: agentNames.get(run.agentId) ?? "Unknown agent",
          runKind: run.runKind,
          status: run.status,
          simulated: run.simulated,
          dispatchedAt: run.dispatchedAt,
          preparedAt: run.createdAt,
        };
      })
      .sort(sortRuns);

    const failureCutoff = daysAgo(this.ctx.now(), FAILURE_WINDOW_DAYS);
    const recentFailures: FailureView[] = [];
    for (const issue of issues) {
      if (issue.state === "FAILED") {
        recentFailures.push({
          label: `Issue marked failed: ${issue.title}`,
          detail: issue.blockedReason ?? issue.problemStatement,
          at: issue.stateEnteredAt,
          issueId: issue.id,
          projectId: project.id,
        });
      }
    }
    for (const verification of verifications) {
      if (verification.result !== "failed" || verification.createdAt < failureCutoff) continue;
      const issue = issues.find((candidate) => candidate.id === verification.issueId);
      recentFailures.push({
        label: `Verification failed: ${verification.method}`,
        detail: issue?.title ?? "Unknown issue",
        at: verification.createdAt,
        issueId: verification.issueId,
        projectId: project.id,
      });
    }
    for (const run of runs) {
      if (run.status !== "failed" || run.createdAt < failureCutoff) continue;
      const issue = issues.find((candidate) => candidate.id === run.issueId);
      recentFailures.push({
        label: `Agent run failed (${run.runKind})`,
        detail: `${issue?.title ?? "Unknown issue"} — ${run.errorText ?? "no error detail"}`,
        at: run.createdAt,
        issueId: run.issueId,
        projectId: project.id,
      });
    }
    recentFailures.sort((a, b) => b.at.localeCompare(a.at));

    const completionCutoff = daysAgo(this.ctx.now(), COMPLETION_WINDOW_DAYS);
    const recentCompletions = issues
      .filter((issue) => issue.state === "ACCEPTED" && issue.stateEnteredAt >= completionCutoff)
      .sort((a, b) => b.stateEnteredAt.localeCompare(a.stateEnteredAt))
      .slice(0, 6);

    return {
      project,
      counts,
      attention: attention.sort(compareAttention),
      activeRuns,
      blockingFlags: flags.filter((flag) => flag.severity === "blocking"),
      openHumanTasks: tasks,
      awaitingAuthorization: dedupeIssues(awaitingAuthorization),
      awaitingVerification: dedupeIssues(awaitingVerification),
      blocked: issues.filter((issue) => issue.state === "BLOCKED"),
      failed: issues.filter((issue) => issue.state === "FAILED"),
      recentFailures: recentFailures.slice(0, 6),
      recentCompletions,
      recentActivity: activity,
    };
  }

  private attentionReasons(
    issue: Issue,
    data: {
      flags: ContradictionFlag[];
      authorizations: Authorization[];
      runs: AgentRun[];
      verifications: Verification[];
      implementations: Implementation[];
      waiverSatisfied: boolean;
    },
  ): string[] {
    const reasons: string[] = [];
    const now = this.ctx.now();
    const latestImplementation = data.implementations[0];
    const investigationAuthorized = hasInvestigationAuth(data.authorizations, now);
    const hasImplementationAuthorization = hasImplementationAuth(data.authorizations, now);
    const returnedRuns = data.runs.filter((run) => run.status === "result_recorded");
    const activeRuns = data.runs.filter((run) => run.status === "dispatched" || run.status === "prepared");
    const latest = (arr: Verification[]) => [...arr].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

    switch (issue.state) {
      case "CAPTURED":
        reasons.push("Triage the captured issue");
        break;
      case "NEEDS_INVESTIGATION":
        reasons.push(
          investigationAuthorized
            ? "Start the authorized investigation"
            : "Grant read-only investigation authorization (does not authorize changes)",
        );
        break;
      case "INVESTIGATING":
        if (returnedRuns.length > 0) reasons.push("Review the returned investigation result");
        else if (activeRuns.length === 0) reasons.push("No investigation run is active");
        if (!investigationAuthorized) reasons.push("Investigation authorization is missing or expired");
        break;
      case "FINDINGS_READY":
        reasons.push("Review findings and send for a decision");
        break;
      case "AWAITING_DECISION":
        reasons.push("Record a human decision before any implementation");
        break;
      case "AUTHORIZED":
        reasons.push(
          hasImplementationAuthorization
            ? "Begin implementation"
            : "Implementation authorization is missing or expired",
        );
        break;
      case "IMPLEMENTING":
        if (latestImplementation) reasons.push("Move the claimed implementation to verification");
        else if (returnedRuns.length > 0) reasons.push("Record the implementation claim from the returned result");
        else if (activeRuns.length === 0) reasons.push("No implementation run is active");
        break;
      case "AWAITING_VERIFICATION": {
        const afterImplementation = latestImplementation
          ? data.verifications.filter((verification) => verification.createdAt >= latestImplementation.createdAt)
          : data.verifications;
        const latestByMethod = new Map<string, Verification>();
        for (const verification of afterImplementation) {
          const key = `${verification.kind}:${verification.method.toLowerCase()}`;
          const existing = latestByMethod.get(key);
          if (!existing || verification.createdAt > existing.createdAt) latestByMethod.set(key, verification);
        }
        const failing = [...latestByMethod.values()].filter((verification) => verification.result === "failed");
        if (failing.length > 0) reasons.push(`Verification failing: ${failing.map((v) => v.method).join(", ")}`);
        if (!afterImplementation.some((verification) => verification.result === "passed")) {
          reasons.push("Verification required — an agent claim is not verified work");
        }
        if (
          issue.requiresHumanVerification &&
          !data.waiverSatisfied &&
          !afterImplementation.some(
            (verification) => verification.performedByType === "human" && verification.result === "passed",
          )
        ) {
          reasons.push("Human verification required");
        }
        break;
      }
      case "VERIFIED":
        reasons.push("Accept or reopen the verified work");
        break;
      case "BLOCKED":
        reasons.push(`Blocked: ${issue.blockedReason ?? "no reason recorded"}`);
        break;
      case "FAILED":
        reasons.push("Decide the next step after failure");
        break;
      case "REOPENED":
        reasons.push("Triage reopened work");
        break;
      case "REJECTED":
        reasons.push("Rejected — reopen only with new evidence");
        break;
      default:
        break;
    }

    const blocking = data.flags.filter((flag) => flag.severity === "blocking");
    if (blocking.length > 0) {
      reasons.push(
        `${blocking.length} open blocking flag${blocking.length === 1 ? "" : "s"} require a human decision`,
      );
    }
    const latestVerification = latest(data.verifications);
    if (latestVerification?.result === "failed" && issue.state !== "AWAITING_VERIFICATION") {
      reasons.push("The latest verification failed");
    }

    return [...new Set(reasons)];
  }
}

function hasInvestigationAuth(authorizations: Authorization[], now: string): boolean {
  return activeAuthorizations(authorizations, ["investigation", "research"], now).some(
    (authorization) => authorization.permittedActions.includes("read_project_data"),
  );
}

function hasImplementationAuth(authorizations: Authorization[], now: string): boolean {
  return activeAuthorizations(authorizations, ["implementation"], now).some(
    (authorization) =>
      authorization.permittedActions.includes("modify_files") &&
      !authorization.excludedActions.includes("modify_files"),
  );
}

function emptyStateCounts(): Record<IssueState, number> {
  return {
    CAPTURED: 0,
    NEEDS_INVESTIGATION: 0,
    INVESTIGATING: 0,
    FINDINGS_READY: 0,
    AWAITING_DECISION: 0,
    AUTHORIZED: 0,
    IMPLEMENTING: 0,
    AWAITING_VERIFICATION: 0,
    VERIFIED: 0,
    ACCEPTED: 0,
    BLOCKED: 0,
    FAILED: 0,
    REJECTED: 0,
    CANCELLED: 0,
    REOPENED: 0,
  };
}

function dedupeIssues(issues: Issue[]): Issue[] {
  return [...new Map(issues.map((issue) => [issue.id, issue])).values()];
}

function daysAgo(nowIso: string, days: number): string {
  return new Date(Date.parse(nowIso) - days * 24 * 60 * 60 * 1000).toISOString();
}

function compareAttention(a: AttentionItem, b: AttentionItem): number {
  if (a.highPriority !== b.highPriority) return a.highPriority ? -1 : 1;
  return a.since.localeCompare(b.since);
}

function sortRuns(a: ActiveRunView, b: ActiveRunView): number {
  const aTime = a.dispatchedAt ?? a.preparedAt;
  const bTime = b.dispatchedAt ?? b.preparedAt;
  return bTime.localeCompare(aTime);
}
