import {
  ARTIFACT_KINDS,
  type ActivityEvent,
  type Artifact,
  type Decision,
  type FailedApproach,
} from "@/domain/types";
import { formatDateTime, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  Pre,
  SectionCard,
} from "@/components/ui";
import {
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { DecisionStatusBadge, ProvenanceBadge } from "@/components/status";
import type { RunView, TransitionView } from "@/components/issue/types";
import {
  acceptDecisionAction,
  proposeDecisionAction,
  recordFailedApproachAction,
  rejectDecisionAction,
} from "@/server/actions/records";
import { attachArtifactAction } from "@/server/actions/issues";

export function DecisionsCard({
  issueId,
  projectId,
  decisions,
}: {
  issueId: string;
  projectId: string;
  decisions: Decision[];
}) {
  return (
    <SectionCard
      title="Decisions"
      subtitle="A proposal has no authority. Only a human-accepted decision can justify implementation."
      actions={<Badge tone="purple">{decisions.filter((d) => d.status === "accepted").length} accepted</Badge>}
    >
      {decisions.length === 0 ? (
        <EmptyState title="No decision recorded">
          Investigation findings need a decision before implementation can be authorized.
        </EmptyState>
      ) : (
        <div className="list">
          {decisions.map((decision) => (
            <div className="list-item" key={decision.id}>
              <div className="row">
                <span className="list-title">{decision.title}</span>
                <DecisionStatusBadge status={decision.status} />
                <ProvenanceBadge provenance={decision.provenance} />
              </div>
              <p className="small muted" style={{ marginTop: 4 }}>
                <strong>Context:</strong> {decision.context}
              </p>
              <p className="small" style={{ marginTop: 4 }}>
                <strong>Decision:</strong> {decision.decision}
              </p>
              {decision.rationale ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  Rationale: {decision.rationale}
                </p>
              ) : null}
              {decision.options.length > 0 ? (
                <div className="row" style={{ marginTop: 6, gap: 4 }}>
                  <span className="faint small">Options:</span>
                  {decision.options.map((option) => (
                    <span className="tag" key={option.label}>
                      {option.label}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="list-meta">
                <span>Proposed {formatDateTime(decision.createdAt)}</span>
                {decision.decidedAt ? (
                  <span>· decided {formatDateTime(decision.decidedAt)} by {decision.decidedByType}</span>
                ) : null}
              </div>
              {decision.status === "proposed" ? (
                <div className="btn-row" style={{ marginTop: 10 }}>
                  <form action={acceptDecisionAction} className="row">
                    <input type="hidden" name="issueId" value={issueId} />
                    <input type="hidden" name="decisionId" value={decision.id} />
                    <input
                      className="text-input"
                      name="rationale"
                      placeholder="Acceptance note (optional)"
                      style={{ width: 220 }}
                    />
                    <SubmitButton small>Human accept</SubmitButton>
                  </form>
                  <form action={rejectDecisionAction} className="row">
                    <input type="hidden" name="issueId" value={issueId} />
                    <input type="hidden" name="decisionId" value={decision.id} />
                    <input
                      className="text-input"
                      name="reason"
                      placeholder="Rejection reason"
                      required
                      style={{ width: 220 }}
                    />
                    <SubmitButton small tone="danger">
                      Reject
                    </SubmitButton>
                  </form>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <hr className="hr" />
      <Disclosure summary="Propose a decision">
        <form action={proposeDecisionAction} className="form-grid">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="issueId" value={issueId} />
          <TextField label="Title" name="title" required span />
          <TextAreaField label="Context" name="context" required rows={3} />
          <TextAreaField label="Proposed decision" name="decision" required rows={3} />
          <TextAreaField label="Rationale" name="rationale" rows={2} />
          <TextAreaField
            label="Options considered (one per line)"
            name="options"
            rows={3}
            hint="Optional. These are preserved for future agents."
          />
          <SelectField
            label="Supersedes (optional)"
            name="supersedesId"
            placeholder="None"
            options={decisions.map((decision) => ({
              value: decision.id,
              label: `${decision.status} · ${truncate(decision.title, 50)}`,
            }))}
          />
          <div className="span-2">
            <SubmitButton>Propose decision</SubmitButton>
          </div>
        </form>
        <Callout>
          A human must accept the proposal. Acceptance is recorded as project memory; it does not by
          itself authorize implementation.
        </Callout>
      </Disclosure>
    </SectionCard>
  );
}

export function FailuresCard({
  issueId,
  projectId,
  failures,
  runs,
}: {
  issueId: string;
  projectId: string;
  failures: FailedApproach[];
  runs: RunView[];
}) {
  return (
    <SectionCard
      title="Failed approaches"
      subtitle="Dead ends are memory, not embarrassment. Future agents receive these before proposing a fix."
      actions={<Badge tone="warn">{failures.length} recorded</Badge>}
    >
      {failures.length === 0 ? (
        <EmptyState title="No failed approaches recorded">
          Record an approach that did not work so it is not repeated blindly.
        </EmptyState>
      ) : (
        <div className="list">
          {failures.map((failure) => (
            <div className="list-item" key={failure.id}>
              <div className="row">
                <span className="list-title">{failure.title}</span>
                <ProvenanceBadge provenance={failure.provenance} />
              </div>
              <p className="small muted" style={{ marginTop: 4 }}>
                <strong>Approach:</strong> {failure.approach}
              </p>
              <p className="small" style={{ marginTop: 4, color: "var(--warn)" }}>
                <strong>Why it failed:</strong> {failure.whyFailed}
              </p>
              {failure.evidence ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  Evidence: {failure.evidence}
                </p>
              ) : null}
              <div className="list-meta">
                <span>{formatDateTime(failure.createdAt)}</span>
                {failure.issueId === issueId ? <span>· this issue</span> : <span>· project-wide</span>}
              </div>
            </div>
          ))}
        </div>
      )}
      <hr className="hr" />
      <Disclosure summary="Record a failed approach">
        <form action={recordFailedApproachAction} className="form-grid">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="issueId" value={issueId} />
          <TextField label="Title" name="title" required span />
          <TextAreaField label="Approach attempted" name="approach" required rows={3} />
          <TextAreaField label="Why it failed" name="whyFailed" required rows={3} />
          <TextAreaField label="Evidence" name="evidence" rows={2} />
          <SelectField
            label="Related agent run (optional)"
            name="agentRunId"
            placeholder="None"
            options={runs.map((view) => ({
              value: view.run.id,
              label: `${view.run.runKind} · ${view.agentName} · ${formatDateTime(view.run.createdAt)}`,
            }))}
          />
          <div className="span-2">
            <SubmitButton>Record failure</SubmitButton>
          </div>
        </form>
      </Disclosure>
    </SectionCard>
  );
}

export function ArtifactsCard({
  issueId,
  projectId,
  artifacts,
  runs,
}: {
  issueId: string;
  projectId: string;
  artifacts: Artifact[];
  runs: RunView[];
}) {
  return (
    <SectionCard
      title="Artifacts and references"
      subtitle="Links, logs, diffs and notes. References are evidence pointers, not verification."
      actions={<Badge>{artifacts.length} attached</Badge>}
    >
      {artifacts.length === 0 ? (
        <EmptyState title="No artifacts attached" />
      ) : (
        <div className="list">
          {artifacts.map((artifact) => (
            <div className="list-item" key={artifact.id}>
              <div className="row">
                <span className="list-title">{artifact.name}</span>
                <Badge tone="neutral">{titleCase(artifact.kind)}</Badge>
              </div>
              {artifact.reference ? (
                <p className="small muted mono" style={{ marginTop: 4 }}>
                  {artifact.reference}
                </p>
              ) : null}
              {artifact.content ? (
                <div style={{ marginTop: 6 }}>
                  <Pre>{artifact.content}</Pre>
                </div>
              ) : null}
              {artifact.description ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  {artifact.description}
                </p>
              ) : null}
              <div className="list-meta">
                <span>{formatDateTime(artifact.createdAt)}</span>
              </div>
            </div>
          ))}
        </div>
      )}
      <hr className="hr" />
      <Disclosure summary="Attach an artifact">
        <form action={attachArtifactAction} className="form-grid">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="issueId" value={issueId} />
          <TextField label="Name" name="name" required />
          <SelectField
            label="Kind"
            name="kind"
            defaultValue="link"
            options={ARTIFACT_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
          />
          <TextField label="Reference (URL, path, commit)" name="reference" span />
          <TextAreaField label="Content (small text only)" name="content" rows={4} />
          <TextAreaField label="Description" name="description" rows={2} />
          <SelectField
            label="Related agent run (optional)"
            name="agentRunId"
            placeholder="None"
            options={runs.map((view) => ({
              value: view.run.id,
              label: `${view.run.runKind} · ${formatDateTime(view.run.createdAt)}`,
            }))}
          />
          <div className="span-2">
            <SubmitButton>Attach artifact</SubmitButton>
          </div>
        </form>
        <div className="side-note" style={{ marginTop: 8 }}>
          Do not paste credentials or tokens. Foreman does not scan artifact text for secrets.
        </div>
      </Disclosure>
    </SectionCard>
  );
}

export function AuditTrailCard({ activity }: { activity: ActivityEvent[] }) {
  return (
    <SectionCard
      title="Audit trail"
      subtitle="Append-only chronological history for this issue. The database rejects edits and deletes."
      actions={<Badge>{activity.length} events</Badge>}
    >
      {activity.length === 0 ? (
        <EmptyState title="No events yet" />
      ) : (
        <div className="timeline">
          {activity.map((event) => (
            <div className="timeline-item" key={event.id}>
              <div className="timeline-dot tone-accent" />
              <div className="timeline-body">
                <div className="timeline-summary">{event.summary}</div>
                <div className="timeline-meta">
                  <span className="mono">{event.action}</span>
                  <span>· {event.actorType} {event.actorId.slice(0, 10)}</span>
                  <span title={formatDateTime(event.createdAt)}>· {formatDateTime(event.createdAt)}</span>
                </div>
                {event.before !== null || event.after !== null ? (
                  <Disclosure summary="Recorded change">
                    <div className="grid-2">
                      <div>
                        <div className="small faint mono">BEFORE</div>
                        <Pre>{event.before === null ? "null" : JSON.stringify(event.before, null, 2)}</Pre>
                      </div>
                      <div>
                        <div className="small faint mono">AFTER</div>
                        <Pre>{event.after === null ? "null" : JSON.stringify(event.after, null, 2)}</Pre>
                      </div>
                    </div>
                  </Disclosure>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

