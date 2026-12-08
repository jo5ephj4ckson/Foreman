import Link from "next/link";
import { VERIFICATION_RESULTS, type Verification } from "@/domain/types";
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
import { StatusBadge, VerificationResultBadge } from "@/components/status";

export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const query = await searchParams;
  const notice = readNotice(query);
  const resultParam = param(query, "result");
  const result = VERIFICATION_RESULTS.find((candidate) => candidate === resultParam);
  const foreman = getForeman();
  const projects = foreman.projects.list(true);
  const issues = new Map(foreman.issues.list({ limit: 1000 }).map((issue) => [issue.id, issue]));
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));

  const verifications = projects
    .flatMap((project) =>
      foreman.verifications
        .listForProject(project.id, { result, limit: 300 })
        .map((verification) => ({ verification, projectName: project.name })),
    )
    .sort((a, b) => b.verification.createdAt.localeCompare(a.verification.createdAt));

  const awaiting = foreman.issues
    .list({ states: ["AWAITING_VERIFICATION"], limit: 300 })
    .filter((issue) => projects.some((project) => project.id === issue.projectId));

  const passed = verifications.filter(({ verification }) => verification.result === "passed");
  const failed = verifications.filter(({ verification }) => verification.result === "failed");
  const human = verifications.filter(({ verification }) => verification.performedByType === "human");

  return (
    <>
      <PageHeader
        eyebrow="Evidence"
        title="Verification"
        description="Verification is independent evidence recorded after implementation. It is not the agent's claim, and it is not acceptance."
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat label="Checks recorded" value={verifications.length} note="Across all projects" />
        <Stat label="Passed" value={passed.length} tone={passed.length > 0 ? "ok" : undefined} />
        <Stat label="Failed" value={failed.length} tone={failed.length > 0 ? "danger" : undefined} />
        <Stat label="Human performed" value={human.length} note="Agents cannot satisfy this" />
        <Stat
          label="Awaiting verification"
          value={awaiting.length}
          note="Issues with a claim"
          tone={awaiting.length > 0 ? "warn" : undefined}
        />
      </div>

      <div className="row" style={{ marginBottom: 16 }}>
        <Link href="/verification" className={`btn btn-sm ${result ? "btn-ghost" : "btn-primary"}`}>
          All
        </Link>
        {VERIFICATION_RESULTS.map((candidate) => (
          <Link
            key={candidate}
            href={`/verification?result=${candidate}`}
            className={`btn btn-sm ${result === candidate ? "btn-primary" : "btn-ghost"}`}
          >
            {titleCase(candidate)}
          </Link>
        ))}
      </div>

      <SectionCard
        title="Check register"
        subtitle="Passing checks require evidence. Simulated runs cannot appear here as passing evidence."
        flush
      >
        {verifications.length === 0 ? (
          <EmptyState title="No verification records">
            Record a check from an issue that is awaiting verification.
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Result</th>
                  <th>Performer</th>
                  <th>Issue</th>
                  <th>Recorded</th>
                </tr>
              </thead>
              <tbody>
                {verifications.map(({ verification, projectName }) => (
                  <VerificationRow
                    key={verification.id}
                    verification={verification}
                    projectName={projectName}
                    issue={issues.get(verification.issueId) ?? null}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="section-gap">
        <SectionCard
          title="Issues awaiting verification"
          subtitle="These have a claimed implementation. None is complete until evidence and human acceptance exist."
          flush
        >
          {awaiting.length === 0 ? (
            <EmptyState title="Nothing awaiting verification" />
          ) : (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Project</th>
                    <th>State</th>
                    <th>Human verification</th>
                  </tr>
                </thead>
                <tbody>
                  {awaiting.map((issue) => (
                    <tr key={issue.id}>
                      <td>
                        <Link href={`/issues/${issue.id}`}>{truncate(issue.title, 70)}</Link>
                      </td>
                      <td className="faint small">{projectNames.get(issue.projectId) ?? "—"}</td>
                      <td>
                        <StatusBadge state={issue.state} />
                      </td>
                      <td>
                        {issue.requiresHumanVerification ? (
                          <Badge tone="warn">required</Badge>
                        ) : (
                          <Badge tone="muted">not required</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      </div>

      <div className="footer-note">
        {pluralize(awaiting.length, "issue")} awaiting evidence · acceptance happens on the issue
        command surface, never on this page.
      </div>
    </>
  );
}

function VerificationRow({
  verification,
  projectName,
  issue,
}: {
  verification: Verification;
  projectName: string;
  issue: { id: string; title: string } | null;
}) {
  return (
    <tr>
      <td>
        <div className="issue-cell">
          <span className="strong">{verification.method}</span>
          <span className="faint small">{titleCase(verification.kind)}</span>
          {verification.evidence ? (
            <span className="faint small">{truncate(verification.evidence, 130)}</span>
          ) : null}
        </div>
      </td>
      <td>
        <VerificationResultBadge result={verification.result} />
      </td>
      <td>
        <Badge tone={verification.performedByType === "human" ? "ok" : "info"}>
          {verification.performedByType}
        </Badge>
      </td>
      <td>
        <div className="stack-sm">
          {issue ? (
            <Link href={`/issues/${issue.id}`}>{truncate(issue.title, 44)}</Link>
          ) : (
            <span className="faint small">Unknown issue</span>
          )}
          <span className="faint small">{projectName}</span>
        </div>
      </td>
      <td className="faint small nowrap">{formatDateTime(verification.createdAt)}</td>
    </tr>
  );
}
