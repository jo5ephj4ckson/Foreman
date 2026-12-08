import Link from "next/link";
import { getForeman } from "@/services";
import { param, readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, pluralize, truncate } from "@/lib/format";
import {
  Badge,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  Pre,
  SectionCard,
  Stat,
} from "@/components/ui";

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const query = await searchParams;
  const notice = readNotice(query);
  const projectId = param(query, "project");
  const action = param(query, "action");
  const foreman = getForeman();
  const projects = foreman.projects.list(true);
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const selectedProject = projects.find((project) => project.id === projectId) ?? null;
  const actions = foreman.audit.distinctActions(selectedProject?.id);
  const events = foreman.audit.list({
    projectId: selectedProject?.id,
    actions: action && actions.includes(action) ? [action] : undefined,
    limit: 300,
  });
  const issueTitles = new Map(
    foreman.issues.list({ projectId: selectedProject?.id, limit: 1000 }).map((issue) => [issue.id, issue.title]),
  );
  const total = foreman.audit.count(selectedProject?.id);

  return (
    <>
      <PageHeader
        eyebrow="Append-only history"
        title="Activity"
        description="Every significant action, refusal and state change is recorded. The database rejects updates and deletes on these rows."
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat label="Total events" value={total} note={selectedProject ? selectedProject.name : "All projects"} />
        <Stat label="Shown" value={events.length} note="Most recent first" />
        <Stat label="Distinct actions" value={actions.length} />
        <Stat label="Projects" value={projects.length} note="Including archived" />
      </div>

      <SectionCard title="Filter" subtitle="Project-wide history can be narrowed without hiding earlier events.">
        <form method="get" className="row" style={{ gap: 10 }}>
          <select
            name="project"
            defaultValue={selectedProject?.id ?? ""}
            style={{
              background: "#0a1017",
              border: "1px solid var(--border-strong)",
              borderRadius: 6,
              padding: "7px 9px",
              minWidth: 220,
            }}
          >
            <option value="">All projects</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <select
            name="action"
            defaultValue={action && actions.includes(action) ? action : ""}
            style={{
              background: "#0a1017",
              border: "1px solid var(--border-strong)",
              borderRadius: 6,
              padding: "7px 9px",
              minWidth: 260,
            }}
          >
            <option value="">All actions</option>
            {actions.map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
          </select>
          <button type="submit" className="btn btn-sm">
            Apply
          </button>
          {selectedProject || action ? (
            <Link href="/activity" className="btn btn-sm btn-ghost">
              Clear
            </Link>
          ) : null}
        </form>
      </SectionCard>

      <div className="section-gap">
        <SectionCard
          title="Audit trail"
          subtitle={pluralize(events.length, "event")}
          actions={<Badge tone="accent">append-only</Badge>}
        >
          {events.length === 0 ? (
            <EmptyState title="No events match">
              Capture an observation or create a project to start the history.
            </EmptyState>
          ) : (
            <div className="timeline">
              {events.map((event) => (
                <div className="timeline-item" key={event.id}>
                  <div
                    className={`timeline-dot ${
                      event.action.includes("denied") || event.action.includes("fail")
                        ? "tone-danger"
                        : event.action.includes("accepted") || event.action.includes("verified")
                          ? "tone-ok"
                          : event.action.includes("flag")
                            ? "tone-warn"
                            : "tone-accent"
                    }`}
                  />
                  <div className="timeline-body">
                    <div className="timeline-summary">{event.summary}</div>
                    <div className="timeline-meta">
                      <span className="mono">{event.action}</span>
                      <span>· {event.actorType}</span>
                      <span>· {projectNames.get(event.projectId) ?? "project"}</span>
                      {event.issueId ? (
                        <Link href={`/issues/${event.issueId}`}>
                          {issueTitles.get(event.issueId)
                            ? truncate(issueTitles.get(event.issueId)!, 48)
                            : "issue"}
                        </Link>
                      ) : null}
                      <span title={formatDateTime(event.createdAt)}>· {formatDateTime(event.createdAt)}</span>
                    </div>
                    {event.before !== null || event.after !== null || event.metadata ? (
                      <Disclosure summary="Recorded detail">
                        <div className="grid-2">
                          <div>
                            <div className="small faint mono">BEFORE</div>
                            <Pre>{event.before === null ? "null" : safeJson(event.before)}</Pre>
                          </div>
                          <div>
                            <div className="small faint mono">AFTER</div>
                            <Pre>{event.after === null ? "null" : safeJson(event.after)}</Pre>
                          </div>
                        </div>
                        {event.metadata ? (
                          <>
                            <div className="small faint mono" style={{ marginTop: 8 }}>
                              METADATA
                            </div>
                            <Pre>{safeJson(event.metadata)}</Pre>
                          </>
                        ) : null}
                      </Disclosure>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      <div className="footer-note">
        Showed {events.length} of {total} events. Use the project filter to inspect a single project&apos;s
        history; issue-level history is on each issue page.
      </div>
    </>
  );
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
