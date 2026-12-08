import Link from "next/link";
import { CONSTRAINT_CATEGORIES } from "@/domain/types";
import { getForeman } from "@/services";
import { loadProject } from "@/server/page-data";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDate, pluralize, relativeTime, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
  Stat,
} from "@/components/ui";
import {
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { ProjectTabs } from "@/components/project-tabs";
import { StatusBadge } from "@/components/status";
import {
  addConstraintAction,
  retireConstraintAction,
  supersedeConstraintAction,
  updateMissionAction,
} from "@/server/actions/projects";
import { captureObservationAction } from "@/server/actions/observations";

export default async function ProjectOverviewPage({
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
  const view = foreman.dashboard.project(project.id);
  const constraints = foreman.projects.listConstraints(project.id);
  const activeConstraints = constraints.filter((constraint) => constraint.status === "active");
  const recentIssues = foreman.issues.list({ projectId: project.id, limit: 8 });
  const activity = foreman.audit.list({ projectId: project.id, limit: 10 });

  const openIssues = Object.entries(view.counts).reduce((total, [state, count]) => {
    if (state === "ACCEPTED" || state === "CANCELLED") return total;
    return total + count;
  }, 0);

  return (
    <>
      <PageHeader
        eyebrow="Project"
        title={project.name}
        description={project.description ?? undefined}
        back={{ href: "/projects", label: "All projects" }}
        actions={
          <>
            <Badge tone="accent">{project.projectType}</Badge>
            {project.status === "archived" ? <Badge tone="muted">archived</Badge> : null}
          </>
        }
      />
      <ProjectTabs projectId={project.id} active="overview" />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat label="Open issues" value={openIssues} note="Not accepted or cancelled" />
        <Stat
          label="Attention"
          value={view.attention.length}
          note="Waiting on a human"
          tone={view.attention.length > 0 ? "warn" : "ok"}
        />
        <Stat label="Accepted" value={view.counts.ACCEPTED} note="Human-accepted work" tone="ok" />
        <Stat label="Constraints" value={activeConstraints.length} note="Active, non-negotiable" />
        <Stat
          label="Blocking flags"
          value={view.blockingFlags.length}
          note="Contradictions"
          tone={view.blockingFlags.length > 0 ? "danger" : undefined}
        />
      </div>

      <div className="grid-2">
        <SectionCard
          title="Mission"
          subtitle="Human-owned project intent. Agents receive it as context; they cannot edit it."
          actions={
            <Disclosure summary="Edit mission">
              <form action={updateMissionAction} className="form-grid">
                <input type="hidden" name="projectId" value={project.id} />
                <TextAreaField label="Mission" name="mission" defaultValue={project.mission} required />
                <TextField
                  label="Reason for change"
                  name="reason"
                  span
                  placeholder="Why is the mission being restated?"
                />
                <div className="span-2">
                  <SubmitButton>Update mission</SubmitButton>
                </div>
              </form>
            </Disclosure>
          }
        >
          <blockquote
            style={{
              margin: 0,
              paddingLeft: 14,
              borderLeft: "2px solid var(--accent)",
              color: "var(--text)",
              fontSize: 14,
              lineHeight: 1.6,
            }}
          >
            {project.mission}
          </blockquote>
          <div className="list-meta" style={{ marginTop: 12 }}>
            <span>Created {formatDate(project.createdAt)}</span>
            {project.repoReference ? (
              <>
                <span>·</span>
                <span className="mono">{project.repoReference}</span>
              </>
            ) : null}
          </div>
        </SectionCard>

        <SectionCard
          title="Capture an observation"
          subtitle="The original human wording is preserved forever; interpretation is a separate record."
        >
          <form action={captureObservationAction} className="form-grid">
            <input type="hidden" name="projectId" value={project.id} />
            <TextAreaField
              label="What did you observe?"
              name="rawText"
              required
              rows={5}
              placeholder="Monsters are walking on water."
              hint="Write it exactly as you would say it. Foreman will not clean it up or replace it."
            />
            <div className="span-2">
              <SubmitButton>Capture verbatim</SubmitButton>
            </div>
          </form>
          <div className="side-note" style={{ marginTop: 12 }}>
            After capture, go to{" "}
            <Link href={`/projects/${project.id}/observations`}>Observations</Link> to structure it,
            confirm the interpretation, and convert it into an issue.
          </div>
        </SectionCard>
      </div>

      <div className="section-gap">
        <SectionCard
          title="Non-negotiable constraints"
          subtitle="Constraints are human-authored. Foreman raises advisory tension flags but never negotiates them."
          actions={<Badge tone="ok">{pluralize(activeConstraints.length, "active")}</Badge>}
        >
          <div className="list">
            {constraints.length === 0 ? (
              <EmptyState title="No constraints recorded">
                Add the rules that must not be broken, even when an agent believes it has a better idea.
              </EmptyState>
            ) : (
              constraints.map((constraint) => (
                <div className="list-item" key={constraint.id}>
                  <div className="row-between">
                    <div style={{ minWidth: 0 }}>
                      <div className="list-title">{constraint.statement}</div>
                      <div className="list-meta">
                        <Badge tone={constraint.category === "non_negotiable" ? "ok" : "neutral"}>
                          {titleCase(constraint.category)}
                        </Badge>
                        <Badge tone={constraint.status === "active" ? "accent" : "muted"}>
                          {constraint.status}
                        </Badge>
                        <span>{formatDate(constraint.createdAt)}</span>
                        {constraint.supersededById ? (
                          <>
                            <span>·</span>
                            <span>superseded</span>
                          </>
                        ) : null}
                      </div>
                      {constraint.rationale ? (
                        <p className="small muted" style={{ marginTop: 6 }}>
                          {constraint.rationale}
                        </p>
                      ) : null}
                    </div>
                    {constraint.status === "active" ? (
                      <div style={{ minWidth: 240 }}>
                        <Disclosure summary="Replace or retire">
                          <div className="stack-sm">
                            <form action={supersedeConstraintAction} className="form-grid">
                              <input type="hidden" name="projectId" value={project.id} />
                              <input type="hidden" name="constraintId" value={constraint.id} />
                              <TextAreaField label="New statement" name="statement" required rows={3} />
                              <TextField label="Rationale" name="rationale" />
                              <div className="span-2">
                                <SubmitButton small>Supersede constraint</SubmitButton>
                              </div>
                            </form>
                            <hr className="hr" />
                            <form action={retireConstraintAction} className="form-grid">
                              <input type="hidden" name="projectId" value={project.id} />
                              <input type="hidden" name="constraintId" value={constraint.id} />
                              <TextField label="Retirement reason" name="reason" required span />
                              <div className="span-2">
                                <SubmitButton small tone="danger">
                                  Retire constraint
                                </SubmitButton>
                              </div>
                            </form>
                          </div>
                        </Disclosure>
                      </div>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>

          <hr className="hr" />
          <Disclosure summary="Add a constraint">
            <form action={addConstraintAction} className="form-grid">
              <input type="hidden" name="projectId" value={project.id} />
              <TextAreaField
                label="Constraint statement"
                name="statement"
                required
                rows={3}
                placeholder="Ordinary terrestrial monsters must never traverse water."
              />
              <TextAreaField label="Why it matters" name="rationale" rows={2} />
              <SelectField
                label="Category"
                name="category"
                defaultValue="non_negotiable"
                options={CONSTRAINT_CATEGORIES.map((category) => ({
                  value: category,
                  label: titleCase(category),
                }))}
              />
              <div className="span-2">
                <SubmitButton>Add constraint</SubmitButton>
              </div>
            </form>
          </Disclosure>
        </SectionCard>
      </div>

      <div className="grid-2 section-gap">
        <SectionCard
          title="Recent issues"
          subtitle="The project's work queue."
          actions={
            <Link href={`/projects/${project.id}/issues`} className="btn btn-sm btn-ghost">
              All issues
            </Link>
          }
          flush
        >
          {recentIssues.length === 0 ? (
            <EmptyState title="No issues yet">
              Capture an observation and convert it into a structured issue.
            </EmptyState>
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>State</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {recentIssues.map((issue) => (
                    <tr key={issue.id}>
                      <td>
                        <div className="issue-cell">
                          <Link href={`/issues/${issue.id}`}>{issue.title}</Link>
                          <span className="faint small">{truncate(issue.problemStatement, 90)}</span>
                        </div>
                      </td>
                      <td>
                        <StatusBadge state={issue.state} />
                      </td>
                      <td className="faint small nowrap">{formatDate(issue.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Project activity"
          subtitle="Append-only. Nothing here can be edited."
          actions={
            <Link href="/activity" className="btn btn-sm btn-ghost">
              Open audit
            </Link>
          }
        >
          {activity.length === 0 ? (
            <EmptyState title="No activity yet" />
          ) : (
            <div className="timeline">
              {activity.map((event) => (
                <div className="timeline-item" key={event.id}>
                  <div className="timeline-dot tone-accent" />
                  <div className="timeline-body">
                    <div className="timeline-summary">{event.summary}</div>
                    <div className="timeline-meta">
                      <span>{event.action}</span>
                      <span>· {event.actorType}</span>
                      <span>· {relativeTime(event.createdAt)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {view.attention.length > 0 ? (
        <div className="section-gap">
          <Callout tone="warn">
            This project has {pluralize(view.attention.length, "issue")} requiring human attention.
            Open the issue to see exactly which authority or evidence is missing.
          </Callout>
        </div>
      ) : null}
    </>
  );
}
