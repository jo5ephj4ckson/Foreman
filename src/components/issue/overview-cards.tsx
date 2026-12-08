import Link from "next/link";
import {
  AUTHORIZED_ACTIONS,
  AUTHORIZATION_SCOPES,
  CONTRADICTION_KINDS,
  type Authorization,
  type ContradictionFlag,
  type Decision,
  type Issue,
  type Observation,
  type ObservationInterpretation,
  type Project,
} from "@/domain/types";
import {
  ACTION_LABELS,
  SCOPE_DESCRIPTIONS,
  SCOPE_LABELS,
} from "@/domain/authorization/scopes";
import { STATE_LABELS } from "@/domain/workflow/states";
import { isAuthorizationActive } from "@/domain/authorization/policy";
import { formatDateTime, titleCase } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  KeyValues,
  Pre,
  SectionCard,
} from "@/components/ui";
import {
  InlineInput,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { FlagBadge, ProvenanceBadge, StatusBadge } from "@/components/status";
import type { TransitionView } from "@/components/issue/types";
import { grantAuthorizationAction, revokeAuthorizationAction } from "@/server/actions/authorizations";
import { flagContradictionAction, resolveFlagAction, transitionIssueAction } from "@/server/actions/issues";

export function StructuredIssueCard({
  issue,
  project,
  observation,
  interpretations,
}: {
  issue: Issue;
  project: Project;
  observation: Observation | null;
  interpretations: ObservationInterpretation[];
}) {
  const current = interpretations.find((entry) => entry.isCurrent) ?? null;
  return (
    <SectionCard
      title="Structured issue"
      subtitle="The human-approved statement of the problem. Unknowns stay unknown."
      actions={
        observation ? (
          <Link href={`/projects/${project.id}/observations`} className="btn btn-sm btn-ghost">
            Observation
          </Link>
        ) : null
      }
    >
      <KeyValues
        entries={[
          { label: "Problem", value: issue.problemStatement },
          {
            label: "Expected",
            value: issue.expectedBehavior ?? <span className="faint">Not supplied — do not invent it</span>,
          },
          {
            label: "Exceptions",
            value: issue.knownExceptions ?? <span className="faint">Unknown until supplied or investigated</span>,
          },
          {
            label: "Investigation",
            value: issue.requiredInvestigation ?? <span className="faint">Not specified</span>,
          },
          { label: "Kind / severity", value: `${titleCase(issue.issueKind)} · ${issue.severity}` },
          { label: "Opened", value: formatDateTime(issue.createdAt) },
        ]}
      />

      {current ? (
        <>
          <hr className="hr" />
          <div className="row" style={{ marginBottom: 6 }}>
            <Badge tone="neutral">Stored interpretation</Badge>
            <ProvenanceBadge provenance={current.provenance} />
            <Badge tone={current.status === "confirmed" ? "ok" : "warn"}>{current.status}</Badge>
          </div>
          <p className="small muted" style={{ whiteSpace: "pre-wrap" }}>
            {current.summary}
          </p>
          {current.assumptions.length > 0 ? (
            <p className="small faint" style={{ marginTop: 6 }}>
              Assumptions: {current.assumptions.join(" · ")}
            </p>
          ) : null}
        </>
      ) : null}

      {observation ? (
        <>
          <hr className="hr" />
          <div className="small faint mono" style={{ marginBottom: 6 }}>
            ORIGINAL HUMAN WORDING — NEVER REWRITTEN
          </div>
          <Pre>{observation.rawText}</Pre>
        </>
      ) : null}
    </SectionCard>
  );
}

export function TransitionsCard({
  issue,
  transitions,
}: {
  issue: Issue;
  transitions: TransitionView[];
}) {
  return (
    <SectionCard
      title="Workflow actions"
      subtitle="Only transitions allowed by the current state, guards and human authority are actionable."
      actions={<StatusBadge state={issue.state} large />}
    >
      {transitions.length === 0 ? (
        <EmptyState title="No transitions from this state">
          {issue.state === "CANCELLED"
            ? "Cancelled issues are terminal. Capture a new observation to start again."
            : "The state machine defines no further moves."}
        </EmptyState>
      ) : (
        <div className="list">
          {transitions.map((transition) => (
            <div className="list-item" key={transition.id}>
              <div className="row-between">
                <div style={{ minWidth: 0 }}>
                  <div className="list-title">
                    {transition.label}{" "}
                    <span className="faint small">→ {STATE_LABELS[transition.to]}</span>
                  </div>
                  <div className="small muted">{transition.guidance}</div>
                </div>
                <div>
                  {transition.allowed ? (
                    <form action={transitionIssueAction} className="row">
                      <input type="hidden" name="issueId" value={issue.id} />
                      <input type="hidden" name="transitionId" value={transition.id} />
                      {transition.requiresReason ? (
                        <InlineInput
                          name="reason"
                          placeholder="Required reason"
                          required
                          width={240}
                        />
                      ) : null}
                      <SubmitButton
                        small
                        tone={
                          transition.tone === "exception" || transition.tone === "close"
                            ? "danger"
                            : "default"
                        }
                      >
                        {transition.label}
                      </SubmitButton>
                    </form>
                  ) : (
                    <div className="row">
                      <button type="button" className="btn btn-sm" disabled>
                        Blocked
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {transition.blockers.length > 0 ? (
                <ul className="attention-reasons">
                  {transition.blockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ))}
        </div>
      )}
      <hr className="hr" />
      <div className="side-note">
        Transition attempts, including refused ones, are written to the audit trail. Refusals explain
        which guard failed.
      </div>
    </SectionCard>
  );
}

export function FlagsCard({
  projectId,
  issueId,
  flags,
}: {
  projectId: string;
  issueId: string;
  flags: ContradictionFlag[];
}) {
  return (
    <SectionCard
      title="Contradictions and scope flags"
      subtitle="Blocking flags prevent progress until a human acknowledges or resolves them."
      actions={
        <Badge tone={flags.some((flag) => flag.severity === "blocking" && flag.status === "open") ? "danger" : "neutral"}>
          {flags.filter((flag) => flag.status === "open").length} open
        </Badge>
      }
    >
      {flags.length === 0 ? (
        <EmptyState title="No contradiction flags">
          Scope violations, constraint tensions and claim/verification conflicts appear here.
        </EmptyState>
      ) : (
        <div className="list">
          {flags.map((flag) => (
            <div className="list-item" key={flag.id}>
              <div className="row-between">
                <div style={{ minWidth: 0 }}>
                  <div className="row">
                    <FlagBadge flag={flag} />
                    <Badge tone={flag.status === "open" ? "warn" : "muted"}>{flag.status}</Badge>
                    <span className="faint small">{formatDateTime(flag.createdAt)}</span>
                  </div>
                  <div className="list-title" style={{ marginTop: 5 }}>
                    {flag.summary}
                  </div>
                  {flag.detail ? <p className="small muted" style={{ marginTop: 4 }}>{flag.detail}</p> : null}
                  {flag.resolutionNote ? (
                    <p className="small faint" style={{ marginTop: 4 }}>
                      Resolution: {flag.resolutionNote}
                    </p>
                  ) : null}
                </div>
                {flag.status === "open" ? (
                  <form action={resolveFlagAction} className="row">
                    <input type="hidden" name="issueId" value={issueId} />
                    <input type="hidden" name="flagId" value={flag.id} />
                    <select
                      name="status"
                      defaultValue="resolved"
                      className="text-input"
                      style={{ minWidth: 140 }}
                      aria-label="Flag status"
                    >
                      <option value="acknowledged">Acknowledged</option>
                      <option value="resolved">Resolved</option>
                      <option value="dismissed">Dismissed</option>
                    </select>
                    <InlineInput
                      name="note"
                      placeholder={flag.severity === "blocking" ? "Required note" : "Optional note"}
                      required={flag.severity === "blocking"}
                      width={220}
                    />
                    <SubmitButton small>Record decision</SubmitButton>
                  </form>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <hr className="hr" />
      <Disclosure summary="Raise a contradiction manually">
        <form action={flagContradictionAction} className="form-grid">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="issueId" value={issueId} />
          <SelectField
            label="Kind"
            name="kind"
            defaultValue="manual"
            options={CONTRADICTION_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
          />
          <SelectField
            label="Severity"
            name="severity"
            defaultValue="blocking"
            options={[
              { value: "blocking", label: "Blocking — prevents workflow progress" },
              { value: "advisory", label: "Advisory — for human judgment" },
            ]}
          />
          <TextField label="Summary" name="summary" required span />
          <TextAreaField label="Detail" name="detail" rows={3} />
          <div className="span-2">
            <SubmitButton small>Raise flag</SubmitButton>
          </div>
        </form>
      </Disclosure>
    </SectionCard>
  );
}

export function AuthorizationCard({
  projectId,
  issueId,
  authorizations,
  decisions,
}: {
  projectId: string;
  issueId: string;
  authorizations: Authorization[];
  decisions: Decision[];
}) {
  const acceptedDecisions = decisions.filter((decision) => decision.status === "accepted");
  const now = new Date().toISOString();
  const activeCount = authorizations.filter((authorization) =>
    isAuthorizationActive(authorization, now),
  ).length;
  return (
    <SectionCard
      title="Authorization"
      subtitle="Explicit, scoped and revocable. State never implies permission."
      actions={
        <Badge tone={activeCount > 0 ? "accent" : "muted"}>{activeCount} active</Badge>
      }
    >
      {authorizations.length === 0 ? (
        <EmptyState title="Nothing is authorized">
          Investigation requires a read-only grant. Implementation requires a human-accepted decision
          and an implementation grant.
        </EmptyState>
      ) : (
        <div className="list">
          {authorizations.map((authorization) => {
            const decision = decisions.find((candidate) => candidate.id === authorization.decisionId);
            const isCurrent = isAuthorizationActive(authorization, now);
            return (
              <div className="list-item" key={authorization.id}>
                <div className="row-between">
                  <div style={{ minWidth: 0 }}>
                    <div className="row">
                      <Badge tone={authorization.scope === "implementation" ? "accent" : "info"}>
                        {SCOPE_LABELS[authorization.scope]}
                      </Badge>
                      <Badge tone={isCurrent ? "ok" : "muted"}>
                        {authorization.status === "active" && !isCurrent ? "expired" : authorization.status}
                      </Badge>
                      <span className="faint small">{formatDateTime(authorization.grantedAt)}</span>
                    </div>
                    <div className="list-title" style={{ marginTop: 5 }}>
                      {authorization.statement}
                    </div>
                    <div className="row" style={{ marginTop: 6, gap: 4 }}>
                      {authorization.permittedActions.map((action) => (
                        <span className="tag" key={action}>
                          {ACTION_LABELS[action]}
                        </span>
                      ))}
                    </div>
                    <div className="list-meta">
                      {authorization.expiresAt ? (
                        <span>Expires {formatDateTime(authorization.expiresAt)}</span>
                      ) : (
                        <span>No expiry</span>
                      )}
                      {decision ? (
                        <>
                          <span>·</span>
                          <span>Decision: {decision.title}</span>
                        </>
                      ) : null}
                    </div>
                  </div>
                  {isCurrent ? (
                    <form action={revokeAuthorizationAction} className="row">
                      <input type="hidden" name="issueId" value={issueId} />
                      <input type="hidden" name="authorizationId" value={authorization.id} />
                      <InlineInput name="reason" placeholder="Revocation reason" required width={200} />
                      <SubmitButton small tone="danger">
                        Revoke
                      </SubmitButton>
                    </form>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <hr className="hr" />
      <Disclosure summary="Grant authorization">
        <form action={grantAuthorizationAction} className="form-grid">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="issueId" value={issueId} />
          <SelectField
            label="Scope"
            name="scope"
            required
            defaultValue="investigation"
            options={AUTHORIZATION_SCOPES.map((scope) => ({
              value: scope,
              label: `${SCOPE_LABELS[scope]} — ${SCOPE_DESCRIPTIONS[scope]}`,
            }))}
          />
          <TextField
            label="Expires (UTC, optional)"
            name="expiresAt"
            type="datetime-local"
            hint="Expired grants stop covering runs immediately."
          />
          <TextAreaField
            label="What exactly is authorized?"
            name="statement"
            required
            rows={3}
            placeholder="Investigate where traversal permissions are enforced. Read-only; no changes."
          />
          <SelectField
            label="Decision (required for implementation)"
            name="decisionId"
            placeholder={
              acceptedDecisions.length === 0
                ? "No accepted decision on this issue"
                : "Select an accepted decision"
            }
            options={acceptedDecisions.map((decision) => ({
              value: decision.id,
              label: decision.title,
            }))}
            hint="Implementation cannot be granted without an accepted human decision."
          />
          <div className="span-2">
            <div className="field">
              <label>Permitted actions</label>
              <div className="checkbox-grid">
                {AUTHORIZED_ACTIONS.map((action) => (
                  <label className="check" key={action}>
                    <input type="checkbox" name="permittedActions" value={action} />
                    <span>{ACTION_LABELS[action]}</span>
                  </label>
                ))}
              </div>
              <div className="hint">
                Leave all unchecked to use least-privilege defaults for the selected scope.
                Investigation never includes file changes, commands, deployment or credentials.
              </div>
            </div>
          </div>
          <div className="span-2">
            <SubmitButton>Grant authorization</SubmitButton>
          </div>
        </form>
        <Callout>
          An investigation grant is not permission to fix anything. A review grant is not permission
          to patch. Implementation needs its own decision and grant.
        </Callout>
      </Disclosure>
    </SectionCard>
  );
}
