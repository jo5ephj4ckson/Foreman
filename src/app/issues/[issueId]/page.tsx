import Link from "next/link";
import { RUN_KINDS, type AgentRunKind } from "@/domain/types";
import { HAPPY_PATH, STATE_LABELS, STATE_MEANING } from "@/domain/workflow/states";
import { STATES_FOR_RUN_KIND } from "@/domain/authorization/scopes";
import { getForeman } from "@/services";
import { loadIssue } from "@/server/page-data";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime } from "@/lib/format";
import { Badge, Callout, Notice, PageHeader } from "@/components/ui";
import { StatusBadge } from "@/components/status";
import { AuthorizationCard, FlagsCard, StructuredIssueCard, TransitionsCard } from "@/components/issue/overview-cards";
import {
  FindingsCard,
  ImplementationsCard,
  RunsCard,
  VerificationsCard,
} from "@/components/issue/evidence-cards";
import {
  ArtifactsCard,
  AuditTrailCard,
  DecisionsCard,
  FailuresCard,
} from "@/components/issue/governance-cards";
import { IssueSideRail } from "@/components/issue/side-rail";
import type { RunView } from "@/components/issue/types";

export default async function IssuePage({
  params,
  searchParams,
}: {
  params: Promise<{ issueId: string }>;
  searchParams: Promise<PageSearchParams>;
}) {
  const { issueId } = await params;
  const query = await searchParams;
  const notice = readNotice(query);
  const foreman = getForeman();
  const issue = loadIssue(foreman, issueId);
  const project = foreman.projects.get(issue.projectId);
  const observation = issue.observationId
    ? foreman.observations.get(issue.observationId)
    : null;
  const interpretations = observation
    ? foreman.observations.interpretations(observation.id)
    : [];
  const transitions = foreman.issues.availableTransitions("human", issue.id);
  const history = foreman.issues.history(issue.id);
  const authorizations = foreman.authorizations.listForIssue(issue.id);
  const runs = foreman.runs.listForIssue(issue.id);
  const agents = foreman.agents.list();
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));

  const runViews: RunView[] = runs.map((run) => ({
    run,
    agentName: agentNames.get(run.agentId) ?? "Unknown agent",
    taskPackage: run.taskPackageId ? foreman.runs.getPackage(run.taskPackageId) : null,
  }));
  const implementations = foreman.implementations.listForIssue(issue.id);
  const latestImplementation = implementations.at(-1) ?? null;
  // Selectors only offer evidence the services will accept. The full run list
  // below still shows every run, including failed or prepared ones.
  const implementationRuns = runViews.filter(
    (view) => view.run.runKind === "implementation" && view.run.status === "result_recorded",
  );
  const verificationRuns = runViews.filter(
    (view) =>
      (view.run.runKind === "verification" || view.run.runKind === "review") &&
      view.run.status === "result_recorded" &&
      !view.run.simulated &&
      (!latestImplementation ||
        (view.run.completedAt !== null && view.run.completedAt > latestImplementation.createdAt)),
  );

  const findings = foreman.findings.listForIssue(issue.id, { includeInactive: true });
  const verifications = foreman.verifications.listForIssue(issue.id);
  const decisions = foreman.decisions.list({ issueId: issue.id });
  const failures = foreman.failures.listForProject(project.id, { issueId: issue.id });
  const flags = foreman.contradictions.list({ issueId: issue.id });
  const tasks = foreman.humanTasks.list(project.id).filter((task) => task.issueId === issue.id);
  const artifacts = foreman.artifacts.listForIssue(issue.id);
  const activity = foreman.audit.list({ issueId: issue.id, limit: 80 });
  const availableRunKinds: AgentRunKind[] = RUN_KINDS.filter((kind) =>
    STATES_FOR_RUN_KIND[kind].includes(issue.state),
  );
  const pathIndex = HAPPY_PATH.indexOf(issue.state);
  const blockingFlags = flags.filter((flag) => flag.severity === "blocking" && flag.status === "open");
  const humanVerification = foreman.issues.checkGuard(issue.id, "human_verification");

  return (
    <>
      <PageHeader
        eyebrow={project.name}
        title={
          <span className="issue-title-line">
            {issue.title}
            <StatusBadge state={issue.state} large />
          </span>
        }
        description={STATE_MEANING[issue.state]}
        back={{ href: `/projects/${project.id}/issues`, label: "Project issues" }}
        actions={
          <>
            <Badge tone="neutral">{issue.issueKind.replace(/_/g, " ")}</Badge>
            <Badge tone={issue.severity === "critical" || issue.severity === "high" ? "warn" : "neutral"}>
              {issue.severity}
            </Badge>
            {issue.requiresHumanVerification ? <Badge tone="warn">human verification</Badge> : null}
          </>
        }
      />

      <div className="rail" style={{ marginBottom: 18 }}>
        {HAPPY_PATH.map((state, index) => (
          <span key={state} className="row" style={{ gap: 4 }}>
            <span
              className={`rail-step${pathIndex >= 0 && index < pathIndex ? " done" : ""}${
                state === issue.state ? " current" : ""
              }`}
            >
              {STATE_LABELS[state]}
            </span>
            {index < HAPPY_PATH.length - 1 ? <span className="rail-arrow">→</span> : null}
          </span>
        ))}
      </div>

      {pathIndex === -1 ? (
        <Callout tone="warn">
          This issue is outside the nominal path ({STATE_LABELS[issue.state]}). Its history and
          authorizations still apply; resolve the exception before expecting normal progress.
        </Callout>
      ) : null}

      {notice ? (
        <div style={{ marginTop: 14 }}>
          <Notice tone={notice.tone}>{notice.message}</Notice>
        </div>
      ) : null}

      {blockingFlags.length > 0 ? (
        <div style={{ marginBottom: 16 }}>
          <Callout tone="danger">
            {blockingFlags.length} open blocking flag{blockingFlags.length === 1 ? "" : "s"} stop the
            workflow from advancing. A human must acknowledge or resolve them with a note.
          </Callout>
        </div>
      ) : null}

      {issue.requiresHumanVerification && !humanVerification.ok && issue.state === "AWAITING_VERIFICATION" ? (
        <div style={{ marginBottom: 16 }}>
          <Callout tone="warn">
            This issue requires human verification. Automated checks and agent claims are supporting
            evidence, not a substitute.
          </Callout>
        </div>
      ) : null}

      <div className="columns">
        <div className="stack">
          <StructuredIssueCard
            issue={issue}
            project={project}
            observation={observation}
            interpretations={interpretations}
          />
          <FlagsCard projectId={project.id} issueId={issue.id} flags={flags} />
          <TransitionsCard issue={issue} transitions={transitions} />
          <AuthorizationCard
            projectId={project.id}
            issueId={issue.id}
            authorizations={authorizations}
            decisions={decisions}
          />
          <RunsCard
            issueId={issue.id}
            runs={runViews}
            agents={agents}
            authorizations={authorizations}
            availableRunKinds={availableRunKinds}
            implementationRuns={implementationRuns}
            verificationRuns={verificationRuns}
            issueState={issue.state}
          />
          <FindingsCard issueId={issue.id} findings={findings} runs={runViews} />
          <ImplementationsCard
            issueId={issue.id}
            issueState={issue.state}
            implementations={implementations}
            implementationRuns={implementationRuns}
          />
          <VerificationsCard
            issueId={issue.id}
            issueState={issue.state}
            verifications={verifications}
            implementations={implementations}
            verificationRuns={verificationRuns}
          />
          <DecisionsCard issueId={issue.id} projectId={project.id} decisions={decisions} />
          <FailuresCard
            issueId={issue.id}
            projectId={project.id}
            failures={failures}
            runs={runViews}
          />
          <ArtifactsCard
            issueId={issue.id}
            projectId={project.id}
            artifacts={artifacts}
            runs={runViews}
          />
          <AuditTrailCard activity={activity} />
        </div>

        <IssueSideRail
          project={project}
          issue={issue}
          transitions={transitions}
          history={history}
          tasks={tasks}
          verifications={verifications}
          implementations={implementations}
          runs={runs}
          authorizations={authorizations}
          humanVerification={humanVerification}
        />
      </div>

      <div className="footer-note">
        Issue {issue.id} · opened {formatDateTime(issue.createdAt)} ·{" "}
        {observation ? (
          <Link href={`/projects/${project.id}/observations`}>
            original observation preserved verbatim
          </Link>
        ) : (
          "no observation attached"
        )}
      </div>
    </>
  );
}
