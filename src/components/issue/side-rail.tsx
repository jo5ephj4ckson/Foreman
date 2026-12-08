import Link from "next/link";
import type {
  Authorization,
  HumanTask,
  Issue,
  IssueTransition,
  Project,
  Verification,
  AgentRun,
  Implementation,
} from "@/domain/types";
import { STATE_LABELS } from "@/domain/workflow/states";
import type { GuardCheck } from "@/domain/workflow/guards";
import { SCOPE_LABELS } from "@/domain/authorization/scopes";
import { isAuthorizationActive } from "@/domain/authorization/policy";
import { formatDateTime, titleCase } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  KeyValues,
  SectionCard,
} from "@/components/ui";
import { SubmitButton, TextAreaField, TextField } from "@/components/fields";
import { ClaimBadge, StatusBadge, VerificationResultBadge } from "@/components/status";
import type { TransitionView } from "@/components/issue/types";
import { completeHumanTaskAction, createHumanTaskAction } from "@/server/actions/issues";

export function IssueSideRail({
  project,
  issue,
  transitions,
  history,
  tasks,
  verifications,
  implementations,
  runs,
  authorizations,
  humanVerification,
}: {
  project: Project;
  issue: Issue;
  transitions: TransitionView[];
  history: IssueTransition[];
  tasks: HumanTask[];
  verifications: Verification[];
  implementations: Implementation[];
  runs: AgentRun[];
  authorizations: Authorization[];
  humanVerification: GuardCheck;
}) {
  const allowed = transitions.filter((transition) => transition.allowed);
  const humanPasses = verifications.filter(
    (verification) => verification.performedByType === "human" && verification.result === "passed",
  );
  const now = new Date().toISOString();
  const latestVerification = verifications.at(-1) ?? null;
  const latestImplementation = implementations.at(-1) ?? null;
  const latestClaim = [...runs].reverse().find((run) => run.agentClaim !== null) ?? null;
  const activeAuthorizations = authorizations.filter((authorization) =>
    isAuthorizationActive(authorization, now),
  );
  const recentHistory = [...history].slice(-6).reverse();

  return (
    <div className="stack">
      <SectionCard title="Human action required" subtitle="Everything Foreman can do next, given the rules.">
        {allowed.length === 0 ? (
          <Callout tone="warn">
            No transition is currently allowed. Open the blockers on the workflow card or resolve
            flags.
          </Callout>
        ) : (
          <div className="stack-sm">
            {allowed.map((transition) => (
              <div key={transition.id} className="row-between">
                <span className="small">{transition.label}</span>
                <Badge tone="neutral">{STATE_LABELS[transition.to]}</Badge>
              </div>
            ))}
          </div>
        )}
        <hr className="hr" />
        <div className="row" style={{ marginBottom: 8 }}>
          <StatusBadge state={issue.state} />
          {issue.requiresHumanVerification ? <Badge tone="warn">human verification required</Badge> : null}
        </div>
        <div className="side-note">
          {issue.requiresHumanVerification
            ? humanVerification.message
            : "This issue does not require human verification."}
        </div>
      </SectionCard>

      <SectionCard title="Evidence state" subtitle="Claims, checks and acceptance are separate facts.">
        <KeyValues
          entries={[
            {
              label: "Agent claim",
              value: latestClaim?.agentClaim ? <ClaimBadge claim={latestClaim.agentClaim} /> : <Badge tone="muted">none</Badge>,
            },
            {
              label: "Latest check",
              value: latestVerification ? (
                <div className="stack-sm">
                  <VerificationResultBadge result={latestVerification.result} />
                  <span className="small faint">{latestVerification.method}</span>
                </div>
              ) : (
                <Badge tone="muted">none</Badge>
              ),
            },
            {
              label: "Human checks",
              value: <span>{humanPasses.length} passed</span>,
            },
            {
              label: "Implementation",
              value: latestImplementation ? (
                <span className="small">{latestImplementation.claimStatus.replace(/_/g, " ")}</span>
              ) : (
                <span className="faint">none recorded</span>
              ),
            },
            {
              label: "Authorizations",
              value:
                activeAuthorizations.length > 0 ? (
                  <div className="row" style={{ gap: 4 }}>
                    {activeAuthorizations.map((authorization) => (
                      <span className="tag" key={authorization.id}>
                        {SCOPE_LABELS[authorization.scope]}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="faint">none active</span>
                ),
            },
            {
              label: "Acceptance",
              value:
                issue.state === "ACCEPTED" ? (
                  <Badge tone="ok">accepted by human</Badge>
                ) : (
                  <span className="faint">not accepted</span>
                ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard title="Human-only tasks" subtitle="Work no agent is allowed to do.">
        {tasks.length === 0 ? (
          <p className="small muted">No human tasks on this issue.</p>
        ) : (
          <div className="list">
            {tasks.map((task) => (
              <div className="list-item" key={task.id}>
                <div className="row-between">
                  <div>
                    <div className="list-title">{task.title}</div>
                    {task.detail ? <div className="small muted">{task.detail}</div> : null}
                    <div className="list-meta">
                      <Badge tone={task.status === "open" ? "warn" : "ok"}>{task.status}</Badge>
                      <span>{formatDateTime(task.createdAt)}</span>
                    </div>
                  </div>
                  {task.status === "open" ? (
                    <form action={completeHumanTaskAction}>
                      <input type="hidden" name="issueId" value={issue.id} />
                      <input type="hidden" name="taskId" value={task.id} />
                      <SubmitButton small>Done</SubmitButton>
                    </form>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        )}
        <hr className="hr" />
        <Disclosure summary="Add a human-only task">
          <form action={createHumanTaskAction} className="form-grid">
            <input type="hidden" name="projectId" value={project.id} />
            <input type="hidden" name="issueId" value={issue.id} />
            <TextField label="Task" name="title" required span />
            <TextAreaField label="Detail" name="detail" rows={2} />
            <div className="span-2">
              <SubmitButton small>Add task</SubmitButton>
            </div>
          </form>
        </Disclosure>
      </SectionCard>

      <SectionCard
        title="Transition history"
        subtitle="State changes with actor and reason."
        actions={<Link href="/activity" className="btn btn-sm btn-ghost">Audit</Link>}
      >
        {recentHistory.length === 0 ? (
          <EmptyState title="No transitions yet" />
        ) : (
          <div className="list">
            {recentHistory.map((transition) => (
              <div className="list-item" key={transition.id}>
                <div className="small">
                  <span className="mono faint">
                    {transition.fromState} → {transition.toState}
                  </span>
                </div>
                {transition.reason ? (
                  <p className="small muted" style={{ marginTop: 3 }}>
                    {transition.reason}
                  </p>
                ) : null}
                <div className="list-meta">
                  <span>{transition.actorType}</span>
                  <span>· {formatDateTime(transition.createdAt)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard title="Scope reminder" subtitle="The boundary is stored, not implied.">
        <div className="side-note">
          <strong>Investigate</strong> does not authorize changes. <strong>Audit</strong> does not
          authorize patches. <strong>Implement</strong> is only valid inside an accepted decision and
          an active implementation grant. Foreman writes every refusal to the audit trail.
        </div>
        <hr className="hr" />
        <div className="side-note">
          Project: {project.name}
          <br />
          Issue kind: {titleCase(issue.issueKind)}
          <br />
          Last state change: {formatDateTime(issue.stateEnteredAt)}
        </div>
      </SectionCard>
    </div>
  );
}
