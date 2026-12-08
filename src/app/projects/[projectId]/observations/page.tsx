import Link from "next/link";
import { ISSUE_KINDS, SEVERITIES } from "@/domain/types";
import { getForeman } from "@/services";
import { loadProject } from "@/server/page-data";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  Pre,
  SectionCard,
} from "@/components/ui";
import {
  CheckboxField,
  HiddenField,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { ProjectTabs } from "@/components/project-tabs";
import { ProvenanceBadge } from "@/components/status";
import { captureObservationAction } from "@/server/actions/observations";
import {
  confirmInterpretationAction,
  convertObservationAction,
  interpretObservationAction,
  rejectInterpretationAction,
} from "@/server/actions/observations";

export default async function ObservationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<PageSearchParams>;
}) {
  const { projectId } = await params;
  const query = await searchParams;
  const notice = readNotice(query);
  const foreman = getForeman();
  const project = loadProject(foreman, projectId);
  const observations = foreman.observations.list(project.id);
  const issueTitles = new Map(
    foreman.issues
      .list({ projectId: project.id, limit: 500 })
      .map((issue) => [issue.id, issue.title]),
  );

  return (
    <>
      <PageHeader
        eyebrow="Intake"
        title="Observations"
        description="Informal human reports, captured verbatim. Interpretations are separate, attributed records and must be confirmed before they become an issue."
        back={{ href: `/projects/${project.id}`, label: project.name }}
      />
      <ProjectTabs projectId={project.id} active="observations" />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <SectionCard
        title="New observation"
        subtitle="Type it as you would say it. Punctuation, typos and uncertainty are preserved."
      >
        <form action={captureObservationAction} className="form-grid">
          <input type="hidden" name="projectId" value={project.id} />
          <TextAreaField
            label="Original wording"
            name="rawText"
            required
            rows={4}
            placeholder="The inventory window sometimes loses items after reconnecting."
            hint="Stored immutably. Correcting it later creates a new interpretation, never a rewrite."
          />
          <div className="span-2">
            <SubmitButton>Capture observation</SubmitButton>
          </div>
        </form>
      </SectionCard>

      <div className="section-gap stack">
        {observations.length === 0 ? (
          <SectionCard title="No observations yet">
            <EmptyState title="Capture the first report above">
              Foreman will keep your exact wording and build a structured issue only after you
              confirm an interpretation.
            </EmptyState>
          </SectionCard>
        ) : (
          observations.map((observation) => {
            const interpretations = foreman.observations.interpretations(observation.id);
            const current = interpretations.find((entry) => entry.isCurrent) ?? null;
            return (
              <SectionCard
                key={observation.id}
                title={
                  <span className="row">
                    Observation
                    <Badge tone={observation.status === "linked" ? "ok" : "neutral"}>
                      {observation.status}
                    </Badge>
                    {current ? <ProvenanceBadge provenance={current.provenance} /> : null}
                  </span>
                }
                subtitle={`Captured ${formatDateTime(observation.capturedAt)} by ${observation.capturedByType}`}
                actions={
                  observation.issueId ? (
                    <Link href={`/issues/${observation.issueId}`} className="btn btn-sm">
                      Open issue
                    </Link>
                  ) : null
                }
              >
                <div className="small faint mono" style={{ marginBottom: 6 }}>
                  ORIGINAL HUMAN WORDING — IMMUTABLE
                </div>
                <Pre>{observation.rawText}</Pre>

                {observation.issueId ? (
                  <div className="callout" style={{ marginTop: 14 }}>
                    Converted into issue:{" "}
                    <Link href={`/issues/${observation.issueId}`}>
                      {issueTitles.get(observation.issueId) ?? observation.issueId}
                    </Link>
                  </div>
                ) : (
                  <div className="stack-sm" style={{ marginTop: 16 }}>
                    <Callout>
                      Interpretations are stored separately from the wording above, with their own
                      author and provenance. This MVP has no AI interpretation adapter: you structure
                      the reading manually as the human owner. Convert only after an interpretation is
                      confirmed — or enter your own structured statement.
                    </Callout>

                    <Disclosure summary="Interpret this observation (manual structuring)">
                      <form action={interpretObservationAction} className="form-grid">
                        <input type="hidden" name="projectId" value={project.id} />
                        <input type="hidden" name="observationId" value={observation.id} />
                        <TextAreaField
                          label="Interpretation summary"
                          name="summary"
                          required
                          rows={3}
                          placeholder="Inventory items disappear after reconnecting."
                        />
                        <TextAreaField
                          label="Observed behavior"
                          name="observedBehavior"
                          rows={2}
                          placeholder="9 of 12 slots remain after reconnecting."
                        />
                        <TextAreaField
                          label="Expected behavior"
                          name="expectedBehavior"
                          rows={2}
                          placeholder="All items persist. Leave blank if unknown."
                        />
                        <TextAreaField
                          label="Known exceptions"
                          name="knownExceptions"
                          rows={2}
                          placeholder="Unknown until supplied or investigated."
                        />
                        <TextAreaField
                          label="Required investigation"
                          name="requiredInvestigation"
                          rows={2}
                          placeholder="Determine where inventory state is restored."
                        />
                        <TextAreaField
                          label="Assumptions (one per line)"
                          name="assumptions"
                          rows={2}
                          hint="Assumptions stay labelled as assumptions."
                        />
                        <TextField
                          label="Model / method"
                          name="model"
                          placeholder="manual, or the tool used"
                        />
                        <div className="span-2">
                          <SubmitButton>Store interpretation</SubmitButton>
                        </div>
                      </form>
                      <div className="side-note" style={{ marginTop: 8 }}>
                        This creates a new interpretation record and marks any earlier current
                        interpretation superseded. The original wording above is untouched.
                      </div>
                    </Disclosure>

                    <Disclosure summary={`Interpretations (${interpretations.length})`}>
                      {interpretations.length === 0 ? (
                        <p className="small muted">No interpretation recorded yet.</p>
                      ) : (
                        <div className="stack-sm">
                          {interpretations.map((entry) => (
                            <div key={entry.id} className="list-item">
                              <div className="row-between">
                                <div className="row">
                                  <ProvenanceBadge provenance={entry.provenance} />
                                  <Badge tone={entry.status === "confirmed" ? "ok" : entry.status === "rejected" ? "danger" : "warn"}>
                                    {entry.status}
                                  </Badge>
                                  {entry.isCurrent ? <Badge tone="accent">current</Badge> : null}
                                </div>
                                <span className="faint small">
                                  {entry.authorType} · {formatDateTime(entry.createdAt)}
                                  {entry.model ? ` · ${entry.model}` : ""}
                                </span>
                              </div>
                              <p className="list-title" style={{ marginTop: 6 }}>
                                {entry.summary}
                              </p>
                              {entry.observedBehavior ? (
                                <p className="small muted">
                                  <strong>Observed:</strong> {entry.observedBehavior}
                                </p>
                              ) : null}
                              {entry.expectedBehavior ? (
                                <p className="small muted">
                                  <strong>Expected:</strong> {entry.expectedBehavior}
                                </p>
                              ) : null}
                              {entry.knownExceptions ? (
                                <p className="small muted">
                                  <strong>Exceptions:</strong> {entry.knownExceptions}
                                </p>
                              ) : null}
                              {entry.requiredInvestigation ? (
                                <p className="small muted">
                                  <strong>Investigation:</strong> {entry.requiredInvestigation}
                                </p>
                              ) : null}
                              {entry.assumptions.length > 0 ? (
                                <p className="small muted">
                                  <strong>Assumptions:</strong> {entry.assumptions.join(" · ")}
                                </p>
                              ) : null}
                              {entry.isCurrent && entry.status === "proposed" ? (
                                <div className="btn-row" style={{ marginTop: 8 }}>
                                  <form action={confirmInterpretationAction}>
                                    <input type="hidden" name="projectId" value={project.id} />
                                    <input type="hidden" name="interpretationId" value={entry.id} />
                                    <SubmitButton small>Human confirm</SubmitButton>
                                  </form>
                                  <form action={rejectInterpretationAction} className="row">
                                    <input type="hidden" name="projectId" value={project.id} />
                                    <input type="hidden" name="interpretationId" value={entry.id} />
                                    <input
                                      type="text"
                                      name="reason"
                                      placeholder="Reason for rejection"
                                      required
                                      style={{
                                        background: "#0a1017",
                                        border: "1px solid var(--border-strong)",
                                        borderRadius: 6,
                                        padding: "6px 8px",
                                        width: 220,
                                      }}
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
                    </Disclosure>

                    <Disclosure summary="Convert into a structured issue">
                      <form action={convertObservationAction} className="form-grid">
                        <input type="hidden" name="projectId" value={project.id} />
                        <input type="hidden" name="observationId" value={observation.id} />
                        {current ? (
                          <HiddenField name="interpretationId" value={current.id} />
                        ) : null}
                        <TextField
                          label="Issue title"
                          name="title"
                          required
                          span
                          placeholder="Inventory loses items after reconnect"
                        />
                        <TextAreaField
                          label="Problem statement"
                          name="problemStatement"
                          rows={3}
                          hint="Leave blank to use the confirmed interpretation. Typing your own statement counts as human structuring."
                        />
                        <TextAreaField
                          label="Expected behavior override"
                          name="expectedBehavior"
                          rows={2}
                          hint="Leave blank to use the interpretation, or to remain unknown."
                        />
                        <TextAreaField label="Known exceptions override" name="knownExceptions" rows={2} />
                        <TextAreaField
                          label="Required investigation override"
                          name="requiredInvestigation"
                          rows={2}
                        />
                        <SelectField
                          label="Issue kind"
                          name="issueKind"
                          defaultValue="defect"
                          options={ISSUE_KINDS.map((kind) => ({
                            value: kind,
                            label: titleCase(kind),
                          }))}
                        />
                        <SelectField
                          label="Severity"
                          name="severity"
                          defaultValue="medium"
                          options={SEVERITIES.map((severity) => ({
                            value: severity,
                            label: titleCase(severity),
                          }))}
                        />
                        <CheckboxField
                          label="Require human verification"
                          name="requiresHumanVerification"
                          defaultChecked
                          hint="Recommended: an agent claim will never satisfy this."
                        />
                        <div className="span-2">
                          <SubmitButton>Convert to issue</SubmitButton>
                        </div>
                      </form>
                    </Disclosure>
                  </div>
                )}

                {!observation.issueId && interpretations.length > 0 ? (
                  <div className="side-note" style={{ marginTop: 12 }}>
                    Current interpretation: {current ? truncate(current.summary, 120) : "none (rejected or superseded)"}
                  </div>
                ) : null}
              </SectionCard>
            );
          })
        )}
      </div>
    </>
  );
}
