import Link from "next/link";
import { getForeman } from "@/services";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, pluralize, relativeTime, truncate } from "@/lib/format";
import { STATE_LABELS } from "@/domain/workflow/states";
import {
  Badge,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
  Stat,
} from "@/components/ui";
import { RunStatusBadge, StatusBadge, FlagBadge } from "@/components/status";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const params = await searchParams;
  const notice = readNotice(params);
  const foreman = getForeman();
  const overview = foreman.dashboard.overview();
  const activity = overview.activity;

  const awaitingAuthorization = overview.projects.flatMap((view) =>
    view.awaitingAuthorization.map((issue) => ({ issue, project: view.project })),
  );
  const awaitingVerification = overview.projects.flatMap((view) =>
    view.awaitingVerification.map((issue) => ({ issue, project: view.project })),
  );
  const recentFailures = overview.projects
    .flatMap((view) => view.recentFailures)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);
  const recentCompletions = overview.projects
    .flatMap((view) => view.recentCompletions.map((issue) => ({ issue, project: view.project })))
    .sort((a, b) => b.issue.stateEnteredAt.localeCompare(a.issue.stateEnteredAt))
    .slice(0, 6);
  const openTasks = overview.projects.flatMap((view) =>
    view.openHumanTasks.map((task) => ({ task, project: view.project })),
  );
  const projectNames = new Map(overview.projects.map((view) => [view.project.id, view.project.name]));

  return (
    <>
      <PageHeader
        eyebrow="Command center"
        title="What needs your authority"
        description="Foreman keeps project intent, authorization and evidence in one place. Agent output is a claim until a human verifies and accepts it."
        actions={
          <>
            <Link href="/projects" className="btn btn-ghost">
              Projects
            </Link>
            <Link href="/projects" className="btn btn-primary">
              New project
            </Link>
          </>
        }
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat
          label="Human attention"
          value={overview.totals.attention}
          note="Issues waiting on you"
          tone={overview.totals.attention > 0 ? "warn" : "ok"}
        />
        <Stat label="Projects" value={overview.totals.projects} note="Active locally" />
        <Stat
          label="Agents working"
          value={overview.totals.activeRuns}
          note="Dispatched runs"
          tone="accent"
        />
        <Stat
          label="Awaiting verification"
          value={overview.totals.awaitingVerification}
          note="Claims, not verified work"
          tone={overview.totals.awaitingVerification > 0 ? "warn" : undefined}
        />
        <Stat
          label="Blocking flags"
          value={overview.totals.blockingFlags}
          note="Contradictions needing a decision"
          tone={overview.totals.blockingFlags > 0 ? "danger" : undefined}
        />
      </div>

      {overview.projects.length === 0 ? (
        <SectionCard title="No projects yet" subtitle="Foreman starts with a human-defined mission.">
          <EmptyState title="Create the first project">
            A project holds the mission, non-negotiable constraints, issues and all delegated work.
            <div className="btn-row" style={{ justifyContent: "center", marginTop: 14 }}>
              <Link href="/projects" className="btn btn-primary">
                Create a project
              </Link>
            </div>
          </EmptyState>
        </SectionCard>
      ) : (
        <>
          <SectionCard
            title="Attention queue"
            subtitle="Oldest high-priority items first. Every item links to its command surface."
            actions={<Badge tone="warn">{pluralize(overview.attention.length, "item")}</Badge>}
            flush
          >
            {overview.attention.length === 0 ? (
              <EmptyState title="Nothing requires your authority right now">
                Agents may still be working. Check back after the next result is recorded.
              </EmptyState>
            ) : (
              <div className="card-body" style={{ paddingTop: 4, paddingBottom: 4 }}>
                <div className="attention-list">
                  {overview.attention.map((item) => (
                    <div
                      className={`attention-item${item.highPriority ? " high" : ""}`}
                      key={item.issueId}
                    >
                      <div className="priority" />
                      <div className="attention-body">
                        <div className="issue-title-line">
                          <Link href={`/issues/${item.issueId}`} className="strong">
                            {item.issueTitle}
                          </Link>
                          <StatusBadge state={item.state} />
                          <span className="faint small">{item.projectName}</span>
                        </div>
                        <ul className="attention-reasons">
                          {item.reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      </div>
                      <div className="faint mono small nowrap" title={formatDateTime(item.since)}>
                        {relativeTime(item.since)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </SectionCard>

          <div className="grid-2 section-gap">
            <SectionCard
              title="Agents working"
              subtitle="Prepared runs are awaiting dispatch; dispatched runs are outside Foreman."
              flush
            >
              {overview.activeRuns.length === 0 ? (
                <EmptyState title="No active agent runs">
                  Delegate work only after an explicit authorization exists.
                </EmptyState>
              ) : (
                <div className="table-wrap">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Agent</th>
                        <th>Issue</th>
                        <th>Kind</th>
                        <th>Status</th>
                        <th>Since</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overview.activeRuns.map((run) => (
                        <tr key={run.runId}>
                          <td>
                            <div className="strong">{run.agentName}</div>
                            <div className="faint small">{run.projectId.slice(0, 8)}</div>
                          </td>
                          <td>
                            <Link href={`/issues/${run.issueId}`}>{truncate(run.issueTitle, 44)}</Link>
                          </td>
                          <td className="mono small">{run.runKind}</td>
                          <td>
                            <RunStatusBadge status={run.status} simulated={run.simulated} />
                          </td>
                          <td className="faint small nowrap">
                            {relativeTime(run.dispatchedAt ?? run.preparedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Awaiting authorization or verification"
              subtitle="The two gates most often skipped by agent tooling."
              flush
            >
              <div className="card-body" style={{ paddingTop: 12, paddingBottom: 12 }}>
                <div className="row" style={{ marginBottom: 10 }}>
                  <Badge tone="purple">authorization</Badge>
                  <span className="faint small">{awaitingAuthorization.length} issues</span>
                </div>
                {awaitingAuthorization.length === 0 ? (
                  <p className="small muted">None.</p>
                ) : (
                  <ul className="attention-reasons" style={{ paddingLeft: 16, marginTop: 0 }}>
                    {awaitingAuthorization.slice(0, 5).map(({ issue, project }) => (
                      <li key={issue.id}>
                        <Link href={`/issues/${issue.id}`}>{issue.title}</Link>{" "}
                        <span className="faint">· {project.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <hr className="hr" />
                <div className="row" style={{ marginBottom: 10 }}>
                  <Badge tone="warn">verification</Badge>
                  <span className="faint small">{awaitingVerification.length} issues</span>
                </div>
                {awaitingVerification.length === 0 ? (
                  <p className="small muted">None.</p>
                ) : (
                  <ul className="attention-reasons" style={{ paddingLeft: 16, marginTop: 0 }}>
                    {awaitingVerification.slice(0, 5).map(({ issue }) => (
                      <li key={issue.id}>
                        <Link href={`/issues/${issue.id}`}>{issue.title}</Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </SectionCard>
          </div>

          <div className="grid-2 section-gap">
            <SectionCard title="Recent failures" subtitle="Failed runs, checks and issues." flush>
              {recentFailures.length === 0 ? (
                <EmptyState title="No recent failures" />
              ) : (
                <div className="card-body" style={{ paddingTop: 8, paddingBottom: 8 }}>
                  <div className="list">
                    {recentFailures.map((failure, index) => (
                      <div className="list-item" key={`${failure.label}-${index}`}>
                        <div className="list-title">
                          {failure.issueId ? (
                            <Link href={`/issues/${failure.issueId}`}>{failure.label}</Link>
                          ) : (
                            failure.label
                          )}
                        </div>
                        <div className="list-meta">
                          <span>{failure.detail}</span>
                          <span>·</span>
                          <span>{relativeTime(failure.at)}</span>
                          <span>·</span>
                          <span>{projectNames.get(failure.projectId) ?? ""}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SectionCard>

            <SectionCard title="Recently completed" subtitle="Human-accepted work only." flush>
              {recentCompletions.length === 0 ? (
                <EmptyState title="No recently accepted work">
                  Acceptance is the only completion signal Foreman trusts.
                </EmptyState>
              ) : (
                <div className="card-body" style={{ paddingTop: 8, paddingBottom: 8 }}>
                  <div className="list">
                    {recentCompletions.map(({ issue, project }) => (
                      <div className="list-item" key={issue.id}>
                        <div className="list-title">
                          <Link href={`/issues/${issue.id}`}>{issue.title}</Link>
                        </div>
                        <div className="list-meta">
                          <Badge tone="ok">accepted</Badge>
                          <span>{project.name}</span>
                          <span>·</span>
                          <span>{relativeTime(issue.stateEnteredAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SectionCard>
          </div>

          <div className="section-gap">
            <SectionCard
              title="Activity"
              subtitle="Latest append-only events across all projects."
              actions={
                <Link href="/activity" className="btn btn-sm btn-ghost">
                  Full audit trail
                </Link>
              }
            >
              {activity.length === 0 ? (
                <EmptyState title="No activity yet" />
              ) : (
                <div className="timeline">
                  {activity.map((event) => (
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
                          <span>{event.action}</span>
                          <span>· {event.actorType}</span>
                          <span>· {projectNames.get(event.projectId) ?? "project"}</span>
                          {event.issueId ? (
                            <Link href={`/issues/${event.issueId}`}>issue</Link>
                          ) : null}
                          <span title={formatDateTime(event.createdAt)}>· {relativeTime(event.createdAt)}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          <div className="grid-2 section-gap">
            <SectionCard title="Human-only tasks" subtitle="Things no agent may do for you." flush>
              {openTasks.length === 0 ? (
                <EmptyState title="No open human tasks" />
              ) : (
                <div className="card-body" style={{ paddingTop: 8, paddingBottom: 8 }}>
                  <div className="list">
                    {openTasks.map(({ task, project }) => (
                      <div className="list-item" key={task.id}>
                        <div className="list-title">{task.title}</div>
                        <div className="list-meta">
                          <span>{project.name}</span>
                          {task.issueId ? (
                            <Link href={`/issues/${task.issueId}`}>issue</Link>
                          ) : null}
                          <span>· {relativeTime(task.createdAt)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </SectionCard>

            <SectionCard title="How authority flows" subtitle="The invariant Foreman protects.">
              <div className="stack-sm small muted">
                <div>Human states intent and grants scoped authorization.</div>
                <div>Foreman prepares a focused package and records it before delegation.</div>
                <div>Agents perform work and return claims, findings and evidence.</div>
                <div>
                  Verification is recorded separately. A claim can never satisfy a verification requirement.
                </div>
                <div>Only a human accepts the work.</div>
              </div>
              <hr className="hr" />
              <div className="row">
                <Badge tone="purple">agent claim</Badge>
                <span className="faint">≠</span>
                <Badge tone="ok">verified</Badge>
                <span className="faint">≠</span>
                <Badge tone="accent">accepted</Badge>
              </div>
            </SectionCard>
          </div>
        </>
      )}

      <div className="footer-note">
        Foreman · local SQLite · {pluralize(overview.totals.projects, "active project")} ·{" "}
        {STATE_LABELS.CAPTURED} intake is open
      </div>
    </>
  );
}
