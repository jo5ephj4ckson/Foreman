import Link from "next/link";
import { ISSUE_KINDS, ISSUE_STATES, SEVERITIES } from "@/domain/types";
import { STATE_LABELS } from "@/domain/workflow/states";
import { getForeman } from "@/services";
import { loadProject } from "@/server/page-data";
import { param, readNotice, type PageSearchParams } from "@/lib/params";
import { formatDate, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
} from "@/components/ui";
import {
  CheckboxField,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { ProjectTabs } from "@/components/project-tabs";
import { StatusBadge } from "@/components/status";
import { createIssueAction } from "@/server/actions/issues";

export default async function ProjectIssuesPage({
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
  const stateParam = param(query, "state");
  const search = param(query, "q") ?? "";
  const state = ISSUE_STATES.find((candidate) => candidate === stateParam);
  const issues = foreman.issues.list({
    projectId: project.id,
    states: state ? [state] : undefined,
    search: search || undefined,
    limit: 300,
  });
  const counts = foreman.issues.stateCounts(project.id);

  return (
    <>
      <PageHeader
        eyebrow="Work queue"
        title="Issues"
        description="Every issue has an explicit workflow state, an authorization history and a provenance record."
        back={{ href: `/projects/${project.id}`, label: project.name }}
      />
      <ProjectTabs projectId={project.id} active="issues" />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="row" style={{ marginBottom: 16 }}>
        {ISSUE_STATES.filter((candidate) => counts[candidate] > 0).map((candidate) => (
          <Link
            key={candidate}
            href={`/projects/${project.id}/issues?state=${candidate}`}
            className={`btn btn-sm ${state === candidate ? "btn-primary" : "btn-ghost"}`}
          >
            {STATE_LABELS[candidate]} <span className="faint">{counts[candidate]}</span>
          </Link>
        ))}
        <Link
          href={`/projects/${project.id}/issues`}
          className={`btn btn-sm ${state ? "btn-ghost" : "btn-primary"}`}
        >
          All
        </Link>
      </div>

      <SectionCard
        title="Issue register"
        subtitle={`${issues.length} shown${state ? ` in ${STATE_LABELS[state]}` : ""}`}
        flush
      >
        <form method="get" className="card-body row" style={{ gap: 12 }}>
          <select
            name="state"
            defaultValue={state ?? ""}
            style={{
              background: "#0a1017",
              border: "1px solid var(--border-strong)",
              borderRadius: 6,
              padding: "7px 9px",
            }}
          >
            <option value="">All states</option>
            {ISSUE_STATES.map((candidate) => (
              <option key={candidate} value={candidate}>
                {STATE_LABELS[candidate]}
              </option>
            ))}
          </select>
          <input
            type="text"
            name="q"
            defaultValue={search}
            placeholder="Search title or statement"
            style={{
              background: "#0a1017",
              border: "1px solid var(--border-strong)",
              borderRadius: 6,
              padding: "7px 9px",
              minWidth: 240,
            }}
          />
          <button type="submit" className="btn btn-sm">
            Filter
          </button>
          {state || search ? (
            <Link href={`/projects/${project.id}/issues`} className="btn btn-sm btn-ghost">
              Clear
            </Link>
          ) : null}
        </form>
        {issues.length === 0 ? (
          <EmptyState title="No issues match">
            Capture an observation, or create a standalone issue below.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>State</th>
                  <th>Severity</th>
                  <th>Kind</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {issues.map((issue) => (
                  <tr key={issue.id}>
                    <td>
                      <div className="issue-cell">
                        <Link href={`/issues/${issue.id}`}>{issue.title}</Link>
                        <span className="faint small">{truncate(issue.problemStatement, 110)}</span>
                      </div>
                    </td>
                    <td>
                      <StatusBadge state={issue.state} />
                    </td>
                    <td>
                      <Badge tone={issue.severity === "critical" || issue.severity === "high" ? "warn" : "neutral"}>
                        {issue.severity}
                      </Badge>
                    </td>
                    <td>
                      <Badge>{titleCase(issue.issueKind)}</Badge>
                    </td>
                    <td className="faint small nowrap">{formatDate(issue.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="section-gap">
        <SectionCard
          title="Create a standalone issue"
          subtitle="Use this for work that needs no observed report. It still starts in CAPTURED and requires triage."
        >
          <Disclosure summary="New issue form">
            <form action={createIssueAction} className="form-grid">
              <input type="hidden" name="projectId" value={project.id} />
              <TextField label="Issue title" name="title" required span />
              <TextAreaField label="Problem statement" name="problemStatement" required rows={3} />
              <TextAreaField label="Expected behavior" name="expectedBehavior" rows={2} />
              <TextAreaField label="Known exceptions" name="knownExceptions" rows={2} />
              <TextAreaField
                label="Required investigation"
                name="requiredInvestigation"
                rows={2}
              />
              <SelectField
                label="Issue kind"
                name="issueKind"
                defaultValue="task"
                options={ISSUE_KINDS.map((kind) => ({ value: kind, label: titleCase(kind) }))}
              />
              <SelectField
                label="Severity"
                name="severity"
                defaultValue="medium"
                options={SEVERITIES.map((severity) => ({ value: severity, label: titleCase(severity) }))}
              />
              <CheckboxField
                label="Require human verification"
                name="requiresHumanVerification"
                defaultChecked
              />
              <div className="span-2">
                <SubmitButton>Create issue</SubmitButton>
              </div>
            </form>
          </Disclosure>
        </SectionCard>
      </div>
    </>
  );
}
