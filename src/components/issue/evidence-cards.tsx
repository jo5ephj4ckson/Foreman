import {
  AGENT_CLAIMS,
  AUTHORIZED_ACTIONS,
  CONFIDENCES,
  FINDING_KINDS,
  IMPLEMENTATION_CLAIM_STATUSES,
  VERIFICATION_KINDS,
  VERIFICATION_RESULTS,
  type Agent,
  type AgentRun,
  type AgentRunKind,
  type Authorization,
  type Finding,
  type Implementation,
  type IssueState,
  type Verification,
} from "@/domain/types";
import {
  ACTION_LABELS,
  DISPATCH_STATES_FOR_RUN_KIND,
  RUN_KIND_LABELS,
} from "@/domain/authorization/scopes";
import { isAuthorizationActive } from "@/domain/authorization/policy";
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
  CheckboxGroup,
  InlineInput,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { ClaimBadge, ProvenanceBadge, RunStatusBadge, VerificationResultBadge } from "@/components/status";
import type { RunView } from "@/components/issue/types";
import {
  addRunFeedbackAction,
  cancelRunAction,
  dispatchRunAction,
  prepareRunAction,
  recordRunFailureAction,
  recordRunResultAction,
} from "@/server/actions/runs";
import {
  addFindingAction,
  recordImplementationAction,
  recordVerificationAction,
  setFindingStatusAction,
} from "@/server/actions/records";

function runLabel(run: AgentRun): string {
  return `${run.runKind} run · ${formatDateTime(run.createdAt)} · ${run.id.slice(0, 8)}`;
}

export function RunsCard({
  issueId,
  runs,
  agents,
  authorizations,
  availableRunKinds,
  implementationRuns,
  verificationRuns,
  issueState,
}: {
  issueId: string;
  runs: RunView[];
  agents: Agent[];
  authorizations: Authorization[];
  availableRunKinds: AgentRunKind[];
  implementationRuns: RunView[];
  verificationRuns: RunView[];
  issueState: string;
}) {
  const enabledAgents = agents.filter((agent) => agent.enabled);
  const now = new Date().toISOString();
  const activeAuthorizations = authorizations.filter((authorization) =>
    isAuthorizationActive(authorization, now),
  );

  return (
    <SectionCard
      title="Agent runs"
      subtitle="Each run stores the exact package sent, the agent's claim and what it reported doing. Claims are not verification."
      actions={<Badge tone="accent">{runs.length} recorded</Badge>}
    >
      {runs.length === 0 ? (
        <EmptyState title="No delegated work yet">
          Prepare a run after an authorization exists. The package is snapshotted before dispatch.
        </EmptyState>
      ) : (
        <div className="stack">
          {runs.map((view) => {
            const { run, agentName, taskPackage } = view;
            const linkedAuthorization = run.authorizationId
              ? authorizations.find((authorization) => authorization.id === run.authorizationId)
              : null;
            const authorizationActive = Boolean(
              linkedAuthorization &&
                isAuthorizationActive(linkedAuthorization, new Date().toISOString()),
            );
            const canDispatch =
              run.status === "prepared" &&
              DISPATCH_STATES_FOR_RUN_KIND[run.runKind].includes(issueState) &&
              authorizationActive;
            const dispatchBlockedReason = !linkedAuthorization
              ? "This run has no authorization and cannot be dispatched."
              : !authorizationActive
                ? "The authorization for this run is expired or revoked. Grant fresh authority first."
                : "Begin implementation before dispatching an implementation package.";
            return (
              <div className="list-item" key={run.id}>
                <div className="row-between">
                  <div>
                    <div className="row">
                      <span className="strong">{agentName}</span>
                      <Badge tone="neutral">{RUN_KIND_LABELS[run.runKind]}</Badge>
                      <RunStatusBadge status={run.status} simulated={run.simulated} />
                      <ClaimBadge claim={run.agentClaim} />
                    </div>
                    <div className="list-meta">
                      <span>{formatDateTime(run.createdAt)}</span>
                      {run.dispatchedAt ? <span>· dispatched {formatDateTime(run.dispatchedAt)}</span> : null}
                      {run.completedAt ? <span>· completed {formatDateTime(run.completedAt)}</span> : null}
                      {run.costUsd !== null ? <span>· ${run.costUsd.toFixed(4)}</span> : null}
                      {run.tokenUsage ? (
                        <span>
                          ·{" "}
                          {run.tokenUsage.total ??
                            (run.tokenUsage.input ?? 0) + (run.tokenUsage.output ?? 0)}{" "}
                          tokens
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="row">
                    {run.status === "prepared" ? (
                      canDispatch ? (
                        <form action={dispatchRunAction}>
                          <input type="hidden" name="issueId" value={issueId} />
                          <input type="hidden" name="runId" value={run.id} />
                          <SubmitButton small>Mark dispatched</SubmitButton>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled
                          title={dispatchBlockedReason}
                        >
                          Mark dispatched
                        </button>
                      )
                    ) : null}
                    {run.status === "prepared" || run.status === "dispatched" ? (
                      <form action={cancelRunAction} className="row">
                        <input type="hidden" name="issueId" value={issueId} />
                        <input type="hidden" name="runId" value={run.id} />
                        <InlineInput name="reason" placeholder="Cancel reason" required width={170} />
                        <SubmitButton small tone="danger">
                          Cancel
                        </SubmitButton>
                      </form>
                    ) : null}
                  </div>
                </div>

                {run.simulated ? (
                  <Callout tone="warn">
                    Simulated run. Its output is a test double, not evidence of real work, and cannot
                    support a passing verification.
                  </Callout>
                ) : null}

                {run.claimSummary ? (
                  <p className="small" style={{ marginTop: 8 }}>
                    <span className="faint mono">AGENT CLAIM — </span>
                    {run.claimSummary}
                  </p>
                ) : null}
                {run.errorText ? (
                  <p className="small" style={{ marginTop: 6, color: "var(--danger)" }}>
                    Error: {run.errorText}
                  </p>
                ) : null}
                {run.reportedActions.length > 0 ? (
                  <div className="row" style={{ marginTop: 6, gap: 4 }}>
                    <span className="faint small">Reported actions:</span>
                    {run.reportedActions.map((action) => (
                      <span className="tag" key={action}>
                        {ACTION_LABELS[action]}
                      </span>
                    ))}
                  </div>
                ) : null}
                {run.reportedChanges.length > 0 ? (
                  <div className="row" style={{ marginTop: 6, gap: 4 }}>
                    <span className="faint small">Reported changes:</span>
                    {run.reportedChanges.map((change) => (
                      <span className="tag" key={change}>
                        {change}
                      </span>
                    ))}
                  </div>
                ) : null}
                {run.humanFeedback ? (
                  <p className="small faint" style={{ marginTop: 6 }}>
                    Human feedback: {run.humanFeedback}
                  </p>
                ) : null}

                <div className="stack-sm" style={{ marginTop: 10 }}>
                  {taskPackage ? (
                    <Disclosure summary={`Task package sent to the agent · ${taskPackage.itemCount} items · ~${taskPackage.tokenEstimate} tokens`}>
                      <div className="list-meta" style={{ marginBottom: 8 }}>
                        <span>Package {taskPackage.id.slice(0, 8)}</span>
                        <span>· authorization {taskPackage.authorizationId?.slice(0, 8) ?? "none"}</span>
                      </div>
                      {taskPackage.excluded.length > 0 ? (
                        <div className="small faint" style={{ marginBottom: 8 }}>
                          Excluded / notes: {taskPackage.excluded.join(" ")}
                        </div>
                      ) : null}
                      <Pre tall>{taskPackage.instructions}</Pre>
                    </Disclosure>
                  ) : null}
                  {run.rawResult ? (
                    <Disclosure summary="Raw result as returned">
                      <Pre>{run.rawResult}</Pre>
                    </Disclosure>
                  ) : null}

                  {run.status === "dispatched" ? (
                    <Disclosure summary="Record returned result">
                      <form action={recordRunResultAction} className="form-grid">
                        <input type="hidden" name="issueId" value={issueId} />
                        <input type="hidden" name="runId" value={run.id} />
                        <SelectField
                          label="Agent claim"
                          name="claim"
                          required
                          options={AGENT_CLAIMS.map((claim) => ({ value: claim, label: claim }))}
                          hint="Stored as a claim, never as truth."
                        />
                        <TextField label="Cost in USD (optional)" name="costUsd" type="number" step={0.0001} />
                        <TextAreaField
                          label="Claim summary"
                          name="claimSummary"
                          required
                          rows={3}
                        />
                        <TextAreaField
                          label="Raw result (preserved verbatim)"
                          name="rawResult"
                          rows={5}
                          hint="Paste the agent's answer exactly as returned."
                        />
                        <CheckboxGroup
                          label="Reported actions"
                          name="reportedActions"
                          options={AUTHORIZED_ACTIONS.map((action) => ({
                            value: action,
                            label: ACTION_LABELS[action],
                          }))}
                          hint="Anything outside the grant becomes a blocking flag."
                        />
                        <TextAreaField
                          label="Reported changes (one per line)"
                          name="reportedChanges"
                          rows={3}
                          placeholder="src/movement/resolver.ts"
                        />
                        <TextField label="Token input (optional)" name="inputTokens" type="number" />
                        <TextField label="Token output (optional)" name="outputTokens" type="number" />
                        <TextAreaField
                          label="Error text (if the run failed)"
                          name="errorText"
                          rows={2}
                        />
                        <div className="span-2">
                          <div className="small faint mono" style={{ marginTop: 6 }}>
                            OPTIONAL FINDING FROM THIS RESULT
                          </div>
                        </div>
                        <TextField label="Finding title" name="findingTitle" />
                        <SelectField
                          label="Finding kind"
                          name="findingKind"
                          defaultValue="finding"
                          options={FINDING_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
                        />
                        <TextAreaField
                          label="Finding statement"
                          name="findingStatement"
                          rows={3}
                        />
                        <SelectField
                          label="Finding provenance"
                          name="findingProvenance"
                          defaultValue="agent_discovered"
                          options={[
                            { value: "agent_discovered", label: "Agent discovered" },
                            { value: "agent_inferred", label: "Agent inferred (hypothesis)" },
                          ]}
                        />
                        <SelectField
                          label="Confidence"
                          name="findingConfidence"
                          placeholder="Not stated"
                          options={CONFIDENCES.map((confidence) => ({
                            value: confidence,
                            label: confidence,
                          }))}
                        />
                        <TextAreaField label="Finding evidence" name="findingEvidence" rows={2} />
                        <div className="span-2">
                          <SubmitButton>Record result</SubmitButton>
                        </div>
                      </form>
                    </Disclosure>
                  ) : null}

                  {run.status === "prepared" || run.status === "dispatched" ? (
                    <Disclosure summary="Record a run failure">
                      <form action={recordRunFailureAction} className="form-grid">
                        <input type="hidden" name="issueId" value={issueId} />
                        <input type="hidden" name="runId" value={run.id} />
                        <TextField label="Failure detail" name="errorText" required span />
                        <div className="span-2">
                          <SubmitButton small tone="danger">
                            Mark run failed
                          </SubmitButton>
                        </div>
                      </form>
                    </Disclosure>
                  ) : null}

                  <Disclosure summary={run.humanFeedback ? "Update human feedback" : "Add human feedback"}>
                    <form action={addRunFeedbackAction} className="form-grid">
                      <input type="hidden" name="issueId" value={issueId} />
                      <input type="hidden" name="runId" value={run.id} />
                      <TextAreaField label="Feedback" name="feedback" required rows={3} />
                      <div className="span-2">
                        <SubmitButton small>Attach feedback</SubmitButton>
                      </div>
                    </form>
                  </Disclosure>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <hr className="hr" />
      <Disclosure summary={`Prepare a new run${availableRunKinds.length === 0 ? " (no run kind allowed in this state)" : ""}`}>
        {availableRunKinds.length === 0 ? (
          <Callout tone="warn">
            The issue is in {issueState.replace(/_/g, " ")}. Implementations can only be delegated from
            AUTHORIZED or IMPLEMENTING; verification only from AWAITING_VERIFICATION.
          </Callout>
        ) : (
          <form action={prepareRunAction} className="form-grid">
            <input type="hidden" name="issueId" value={issueId} />
            <SelectField
              label="Agent"
              name="agentId"
              required
              options={enabledAgents.map((agent) => ({
                value: agent.id,
                label: `${agent.name} · ${agent.role} · ${agent.providerKey}`,
              }))}
              hint="Register more agents on the Agents page."
            />
            <SelectField
              label="Run kind"
              name="runKind"
              required
              options={availableRunKinds.map((kind) => ({
                value: kind,
                label: RUN_KIND_LABELS[kind],
              }))}
            />
            <SelectField
              label="Authorization"
              name="authorizationId"
              placeholder="Auto-select matching active grant"
              options={activeAuthorizations.map((authorization) => ({
                value: authorization.id,
                label: `${authorization.scope} · ${truncate(authorization.statement, 60)}`,
              }))}
              hint="A run cannot be prepared without a matching active authorization."
            />
            <TextField label="Purpose (optional)" name="purpose" />
            <div className="span-2">
              <SubmitButton>Prepare package</SubmitButton>
            </div>
          </form>
        )}
      </Disclosure>
      <div className="side-note" style={{ marginTop: 10 }}>
        The manual provider does not contact any model. Copy the stored package to your tool, then
        record the returned result exactly. Implementation runs: {implementationRuns.length} ·
        verification runs: {verificationRuns.length}.
      </div>
    </SectionCard>
  );
}

export function FindingsCard({
  issueId,
  findings,
  runs,
}: {
  issueId: string;
  findings: Finding[];
  runs: RunView[];
}) {
  const activeFindings = findings.filter((finding) => finding.status === "active");
  return (
    <SectionCard
      title="Findings"
      subtitle="What investigation established, with provenance. Inferences remain labelled."
      actions={<Badge tone="info">{activeFindings.length} active</Badge>}
    >
      {findings.length === 0 ? (
        <EmptyState title="No findings recorded">
          Investigation cannot be marked ready without at least one finding.
        </EmptyState>
      ) : (
        <div className="list">
          {findings.map((finding) => (
            <div className="list-item" key={finding.id}>
              <div className="row">
                <span className="list-title">{finding.title}</span>
                <ProvenanceBadge provenance={finding.provenance} />
                <Badge tone="neutral">{titleCase(finding.kind)}</Badge>
                {finding.confidence ? <Badge tone="muted">{finding.confidence} confidence</Badge> : null}
                {finding.status !== "active" ? <Badge tone="muted">{finding.status}</Badge> : null}
              </div>
              <p className="small muted" style={{ marginTop: 4 }}>
                {finding.statement}
              </p>
              {finding.evidence ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  Evidence: {finding.evidence}
                </p>
              ) : null}
                                <div className="list-meta">
                    <span>{formatDateTime(finding.createdAt)}</span>
                    {finding.agentRunId ? <span>· run {finding.agentRunId.slice(0, 8)}</span> : null}
                    {finding.contradictsFindingId ? (
                      <span>· contradicts {finding.contradictsFindingId.slice(0, 8)}</span>
                    ) : null}
                  </div>
                  {finding.status === "active" ? (
                    <form action={setFindingStatusAction} className="row" style={{ marginTop: 8 }}>
                      <input type="hidden" name="issueId" value={issueId} />
                      <input type="hidden" name="findingId" value={finding.id} />
                      <select
                        name="status"
                        defaultValue="refuted"
                        className="text-input"
                        style={{ minWidth: 130 }}
                        aria-label="Finding status"
                      >
                        <option value="refuted">Refute</option>
                        <option value="superseded">Supersede</option>
                      </select>
                      <InlineInput name="reason" placeholder="Reason (required)" required width={220} />
                      <SubmitButton small>Change status</SubmitButton>
                    </form>
                  ) : null}
            </div>
          ))}
        </div>
      )}

      <hr className="hr" />
      <Disclosure summary="Add a finding">
        <form action={addFindingAction} className="form-grid">
          <input type="hidden" name="issueId" value={issueId} />
          <TextField label="Title" name="title" required span />
          <TextAreaField label="Statement" name="statement" required rows={3} />
          <SelectField
            label="Kind"
            name="kind"
            defaultValue="finding"
            options={FINDING_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
          />
          <SelectField
            label="Provenance"
            name="provenance"
            defaultValue="observed"
            options={[
              { value: "observed", label: "Observed" },
              { value: "human_provided", label: "Human provided" },
              { value: "agent_discovered", label: "Agent discovered (relayed)" },
              { value: "agent_inferred", label: "Agent inferred (hypothesis)" },
            ]}
            hint="Only discovered/inferred provenance is allowed for agent-authored findings."
          />
          <SelectField
            label="Confidence"
            name="confidence"
            placeholder="Not stated"
            options={CONFIDENCES.map((confidence) => ({ value: confidence, label: confidence }))}
          />
          <TextField label="Evidence" name="evidence" />
          <SelectField
            label="From agent run (optional)"
            name="agentRunId"
            placeholder="None"
            options={runs.map((view) => ({ value: view.run.id, label: runLabel(view.run) }))}
          />
          <SelectField
            label="Contradicts finding (optional)"
            name="contradictsFindingId"
            placeholder="None"
            options={activeFindings.map((finding) => ({
              value: finding.id,
              label: finding.title,
            }))}
          />
          <div className="span-2">
            <SubmitButton>Record finding</SubmitButton>
          </div>
        </form>
      </Disclosure>
    </SectionCard>
  );
}

export function ImplementationsCard({
  issueId,
  issueState,
  implementations,
  implementationRuns,
}: {
  issueId: string;
  issueState: IssueState;
  implementations: Implementation[];
  implementationRuns: RunView[];
}) {
  const canRecord = issueState === "IMPLEMENTING" || issueState === "AWAITING_VERIFICATION";
  return (
    <SectionCard
      title="Implementation claims"
      subtitle="What an agent or human reports as changed. Verification is separate and comes later."
      actions={<Badge tone="accent">{implementations.length} recorded</Badge>}
    >
      {implementations.length === 0 ? (
        <EmptyState title="No implementation recorded">
          A claimed implementation is required before the issue can enter verification.
        </EmptyState>
      ) : (
        <div className="list">
          {implementations.map((implementation) => (
            <div className="list-item" key={implementation.id}>
              <div className="row">
                <span className="list-title">{implementation.summary}</span>
                <Badge tone={implementation.claimStatus === "claimed_complete" ? "accent" : "warn"}>
                  {implementation.claimStatus.replace(/_/g, " ")}
                </Badge>
                {implementation.status !== "claimed" ? (
                  <Badge tone="muted">{implementation.status}</Badge>
                ) : null}
              </div>
              {implementation.details ? (
                <p className="small muted" style={{ marginTop: 4 }}>
                  {implementation.details}
                </p>
              ) : null}
              <div className="row" style={{ marginTop: 6, gap: 4 }}>
                {implementation.changedScope.map((scope) => (
                  <span className="tag" key={scope}>
                    {scope}
                  </span>
                ))}
                {implementation.commitReference ? (
                  <span className="tag">commit {implementation.commitReference}</span>
                ) : null}
              </div>
              {implementation.evidence ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  Evidence: {implementation.evidence}
                </p>
              ) : null}
              <div className="list-meta">
                <span>{formatDateTime(implementation.createdAt)}</span>
                {implementation.agentRunId ? (
                  <span>· run {implementation.agentRunId.slice(0, 8)}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <hr className="hr" />
      {canRecord ? (
        <Disclosure summary="Record an implementation claim">
          <form action={recordImplementationAction} className="form-grid">
          <input type="hidden" name="issueId" value={issueId} />
          <TextField label="Summary" name="summary" required span />
          <TextAreaField label="Details" name="details" rows={3} />
          <TextAreaField
            label="Changed scope (one per line)"
            name="changedScope"
            rows={3}
            placeholder="src/movement/resolver.ts"
          />
          <TextField label="Commit reference" name="commitReference" />
          <SelectField
            label="Claim status"
            name="claimStatus"
            defaultValue="claimed_complete"
            options={IMPLEMENTATION_CLAIM_STATUSES.map((status) => ({
              value: status,
              label: status.replace(/_/g, " "),
            }))}
          />
          <SelectField
            label="From agent run (optional)"
            name="agentRunId"
            placeholder="None"
            options={implementationRuns.map((view) => ({
              value: view.run.id,
              label: runLabel(view.run),
            }))}
          />
          <TextAreaField label="Evidence" name="evidence" rows={2} />
          <div className="span-2">
            <SubmitButton>Record claim</SubmitButton>
          </div>
          </form>
          <Callout tone="warn">
            Recording a claim without an active implementation authorization raises a blocking flag.
            The claim stays in history, but the workflow cannot advance until a human resolves it.
          </Callout>
        </Disclosure>
      ) : (
        <Callout>
          Implementation claims can be recorded while the issue is implementing or awaiting
          verification. The current state is {issueState.replace(/_/g, " ").toLowerCase()}.
        </Callout>
      )}
    </SectionCard>
  );
}

export function VerificationsCard({
  issueId,
  issueState,
  verifications,
  implementations,
  verificationRuns,
}: {
  issueId: string;
  issueState: IssueState;
  verifications: Verification[];
  implementations: Implementation[];
  verificationRuns: RunView[];
}) {
  const canRecord = issueState !== "ACCEPTED" && issueState !== "CANCELLED";
  return (
    <SectionCard
      title="Verification"
      subtitle="Append-only evidence. A passing check requires evidence; human verification is separate."
      actions={
        <Badge tone={verifications.some((verification) => verification.result === "failed") ? "danger" : "ok"}>
          {verifications.length} recorded
        </Badge>
      }
    >
      {verifications.length === 0 ? (
        <EmptyState title="No verification recorded">
          An agent's success claim does not satisfy this. Record an independent check with evidence.
        </EmptyState>
      ) : (
        <div className="list">
          {verifications.map((verification) => (
            <div className="list-item" key={verification.id}>
              <div className="row">
                <VerificationResultBadge result={verification.result} />
                <span className="list-title">{verification.method}</span>
                <Badge tone="neutral">{titleCase(verification.kind)}</Badge>
                <Badge tone={verification.performedByType === "human" ? "ok" : "info"}>
                  {verification.performedByType}
                </Badge>
              </div>
              {verification.evidence ? (
                <p className="small muted" style={{ marginTop: 4 }}>
                  Evidence: {verification.evidence}
                </p>
              ) : null}
              {verification.notes ? (
                <p className="small faint" style={{ marginTop: 4 }}>
                  Notes: {verification.notes}
                </p>
              ) : null}
              <div className="list-meta">
                <span>{formatDateTime(verification.createdAt)}</span>
                <span>· performer {verification.performedById.slice(0, 12)}</span>
                {verification.agentRunId ? (
                  <span>· run {verification.agentRunId.slice(0, 8)}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}

      <hr className="hr" />
      {canRecord ? (
        <Disclosure summary="Record verification">
          <form action={recordVerificationAction} className="form-grid">
            <input type="hidden" name="issueId" value={issueId} />
          <SelectField
            label="Kind"
            name="kind"
            defaultValue="automated_test"
            options={VERIFICATION_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
          />
          <SelectField
            label="Result"
            name="result"
            defaultValue="passed"
            options={VERIFICATION_RESULTS.map((result) => ({ value: result, label: result }))}
          />
          <TextField label="Method" name="method" required span placeholder="movement.test.ts / manual replay" />
          <SelectField
            label="Performed by"
            name="performedByType"
            defaultValue="human"
            options={[
              { value: "human", label: "Human" },
              { value: "tool", label: "Tool / automated check" },
              { value: "agent", label: "Agent (requires a verification run)" },
            ]}
          />
          <SelectField
            label="Implementation (optional)"
            name="implementationId"
            placeholder="None"
            options={implementations.map((implementation) => ({
              value: implementation.id,
              label: truncate(implementation.summary, 60),
            }))}
          />
          <SelectField
            label="Agent run (for agent verification)"
            name="agentRunId"
            placeholder="None"
            options={verificationRuns.map((view) => ({
              value: view.run.id,
              label: runLabel(view.run),
            }))}
          />
          <TextAreaField
            label="Evidence"
            name="evidence"
            rows={3}
            hint="Required for a passing result. Paste the command and output, or what you observed."
          />
          <TextAreaField label="Notes" name="notes" rows={2} />
          <div className="span-2">
            <SubmitButton>Record verification</SubmitButton>
          </div>
          </form>
          <Callout>
            Simulated runs cannot provide passing verification. An agent verification does not
            satisfy a human-verification requirement.
          </Callout>
        </Disclosure>
      ) : (
        <Callout>
          This issue is {issueState.toLowerCase()}. Reopen it before recording new verification.
        </Callout>
      )}
    </SectionCard>
  );
}
