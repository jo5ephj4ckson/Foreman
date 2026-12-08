import Link from "next/link";
import { DECISION_STATUSES, type Decision } from "@/domain/types";
import { getForeman } from "@/services";
import { param, readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, pluralize, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
  Stat,
} from "@/components/ui";
import { DecisionStatusBadge, ProvenanceBadge } from "@/components/status";

const ORDER: Record<string, number> = { proposed: 0, accepted: 1, rejected: 2, superseded: 3 };

export default async function DecisionsPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const query = await searchParams;
  const notice = readNotice(query);
  const statusParam = param(query, "status");
  const status = DECISION_STATUSES.find((candidate) => candidate === statusParam);
  const foreman = getForeman();
  const decisions = foreman.decisions
    .list({ statuses: status ? [status] : undefined, limit: 500 })
    .sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || b.createdAt.localeCompare(a.createdAt));
  const projects = new Map(foreman.projects.list(true).map((project) => [project.id, project]));
  const issues = new Map(foreman.issues.list({ limit: 1000 }).map((issue) => [issue.id, issue]));
  const accepted = decisions.filter((decision) => decision.status === "accepted");
  const proposed = decisions.filter((decision) => decision.status === "proposed");

  return (
    <>
      <PageHeader
        eyebrow="Human authority"
        title="Decisions"
        description="A proposed decision has no authority. Acceptance is a human act, is written to project memory and is required before implementation can be authorized."
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat label="Proposed" value={proposed.length} note="Awaiting human decision" tone={proposed.length > 0 ? "warn" : undefined} />
        <Stat label="Accepted" value={accepted.length} note="Recorded as project knowledge" tone="ok" />
        <Stat
          label="Rejected"
          value={decisions.filter((decision) => decision.status === "rejected").length}
          note="Reasons preserved"
        />
        <Stat label="Shown" value={decisions.length} note={pluralize(decisions.length, "decision")} />
      </div>

      <div className="row" style={{ marginBottom: 16 }}>
        <Link href="/decisions" className={`btn btn-sm ${status ? "btn-ghost" : "btn-primary"}`}>
          All
        </Link>
        {DECISION_STATUSES.map((candidate) => (
          <Link
            key={candidate}
            href={`/decisions?status=${candidate}`}
            className={`btn btn-sm ${status === candidate ? "btn-primary" : "btn-ghost"}`}
          >
            {titleCase(candidate)}
          </Link>
        ))}
      </div>

      <SectionCard
        title="Decision register"
        subtitle="Each decision links back to the issue where it was proposed and to the project it governs."
        flush
      >
        {decisions.length === 0 ? (
          <EmptyState title="No decisions match">
            Propose a decision from an issue after the findings are ready.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Decision</th>
                  <th>Status</th>
                  <th>Provenance</th>
                  <th>Issue / project</th>
                  <th>Decided</th>
                </tr>
              </thead>
              <tbody>
                {decisions.map((decision) => (
                  <DecisionRow
                    key={decision.id}
                    decision={decision}
                    projectName={projects.get(decision.projectId)?.name ?? "Unknown project"}
                    issue={decision.issueId ? issues.get(decision.issueId) ?? null : null}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="footer-note">
        Accepting a decision also writes a human-provided knowledge entry. That entry keeps its
        provenance; it does not become “verified” without evidence.
      </div>
    </>
  );
}

function DecisionRow({
  decision,
  projectName,
  issue,
}: {
  decision: Decision;
  projectName: string;
  issue: { id: string; title: string } | null;
}) {
  return (
    <tr>
      <td>
        <div className="issue-cell">
          <span className="strong">{decision.title}</span>
          <span className="faint small">{truncate(decision.decision, 150)}</span>
          {decision.options.length > 0 ? (
            <span className="faint small">
              Options: {decision.options.map((option) => option.label).join(" · ")}
            </span>
          ) : null}
        </div>
      </td>
      <td>
        <DecisionStatusBadge status={decision.status} />
      </td>
      <td>
        <ProvenanceBadge provenance={decision.provenance} />
      </td>
      <td>
        <div className="stack-sm">
          {issue ? (
            <Link href={`/issues/${issue.id}`}>{truncate(issue.title, 46)}</Link>
          ) : (
            <span className="faint small">No issue</span>
          )}
          <span className="faint small">{projectName}</span>
        </div>
      </td>
      <td className="faint small nowrap">
        {decision.decidedAt ? (
          <>
            {formatDateTime(decision.decidedAt)}
            <div className="faint">{decision.decidedByType}</div>
          </>
        ) : (
          <Badge tone="warn">pending</Badge>
        )}
      </td>
    </tr>
  );
}
