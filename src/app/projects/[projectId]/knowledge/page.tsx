import Link from "next/link";
import { KNOWLEDGE_KINDS } from "@/domain/types";
import { getForeman } from "@/services";
import { loadProject } from "@/server/page-data";
import { param, readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, titleCase, truncate } from "@/lib/format";
import {
  Badge,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
} from "@/components/ui";
import {
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { ProjectTabs } from "@/components/project-tabs";
import { ProvenanceBadge } from "@/components/status";
import {
  addKnowledgeAction,
  promoteKnowledgeAction,
  retractKnowledgeAction,
  supersedeKnowledgeAction,
} from "@/server/actions/knowledge";

export default async function KnowledgePage({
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
  const kindParam = param(query, "kind");
  const statusParam = param(query, "status");
  const search = param(query, "q") ?? "";
  const kind = KNOWLEDGE_KINDS.find((candidate) => candidate === kindParam);
  const status = ["active", "superseded", "retracted"].find(
    (candidate) => candidate === statusParam,
  ) as "active" | "superseded" | "retracted" | undefined;

  const entries = foreman.knowledge.list(project.id, {
    kinds: kind ? [kind] : undefined,
    statuses: status ? [status] : undefined,
    search: search || undefined,
    limit: 300,
  });
  const passedVerifications = foreman.verifications.listForProject(project.id, { result: "passed" });
  const issueTitles = new Map(
    foreman.issues.list({ projectId: project.id, limit: 500 }).map((issue) => [issue.id, issue.title]),
  );

  return (
    <>
      <PageHeader
        eyebrow="Project memory"
        title="Knowledge"
        description="Structured, provenance-tagged project knowledge. Superseded and retracted entries stay in history but leave future context packages."
        back={{ href: `/projects/${project.id}`, label: project.name }}
      />
      <ProjectTabs projectId={project.id} active="knowledge" />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="columns">
        <div className="stack">
          <SectionCard
            title="Memory register"
            subtitle={`${entries.length} entries matching the current filters`}
            flush
          >
            <form method="get" className="card-body row" style={{ gap: 10 }}>
              <select
                name="kind"
                defaultValue={kind ?? ""}
                style={{
                  background: "#0a1017",
                  border: "1px solid var(--border-strong)",
                  borderRadius: 6,
                  padding: "7px 9px",
                  maxWidth: 220,
                }}
              >
                <option value="">All kinds</option>
                {KNOWLEDGE_KINDS.map((candidate) => (
                  <option key={candidate} value={candidate}>
                    {titleCase(candidate)}
                  </option>
                ))}
              </select>
              <select
                name="status"
                defaultValue={status ?? ""}
                style={{
                  background: "#0a1017",
                  border: "1px solid var(--border-strong)",
                  borderRadius: 6,
                  padding: "7px 9px",
                }}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="superseded">Superseded</option>
                <option value="retracted">Retracted</option>
              </select>
              <input
                type="text"
                name="q"
                defaultValue={search}
                placeholder="Search knowledge"
                style={{
                  background: "#0a1017",
                  border: "1px solid var(--border-strong)",
                  borderRadius: 6,
                  padding: "7px 9px",
                  minWidth: 200,
                }}
              />
              <button className="btn btn-sm" type="submit">
                Filter
              </button>
            </form>

            {entries.length === 0 ? (
              <EmptyState title="No knowledge entries match">
                Accepted decisions, findings, verifications and failed approaches are recorded here
                automatically. You can also add human knowledge directly.
              </EmptyState>
            ) : (
              <div className="card-body" style={{ paddingTop: 4, paddingBottom: 8 }}>
                <div className="list">
                  {entries.map((entry) => (
                    <div className="list-item" key={entry.id}>
                      <div className="row-between">
                        <div style={{ minWidth: 0 }}>
                          <div className="list-title">{entry.title}</div>
                          <div className="list-meta" style={{ marginTop: 4 }}>
                            <Badge tone="neutral">{titleCase(entry.kind)}</Badge>
                            <ProvenanceBadge provenance={entry.provenance} />
                            <Badge tone={entry.status === "active" ? "accent" : "muted"}>
                              {entry.status}
                            </Badge>
                            <span>{entry.authorType}</span>
                            <span>· {formatDateTime(entry.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                      <p className="small muted" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>
                        {truncate(entry.body, 480)}
                      </p>
                      <div className="list-meta">
                        <span className="mono">{entry.sourceType}</span>
                        {entry.issueId ? (
                          <Link href={`/issues/${entry.issueId}`}>
                            {issueTitles.get(entry.issueId) ?? "linked issue"}
                          </Link>
                        ) : null}
                        {entry.tags.length > 0 ? <span>tags: {entry.tags.join(", ")}</span> : null}
                      </div>

                      {entry.status === "active" ? (
                        <div className="stack-sm" style={{ marginTop: 10 }}>
                          <Disclosure summary="Supersede, retract or verify">
                            <div className="stack">
                              <form action={supersedeKnowledgeAction} className="form-grid">
                                <input type="hidden" name="projectId" value={project.id} />
                                <input type="hidden" name="entryId" value={entry.id} />
                                <TextField
                                  label="Replacement title"
                                  name="title"
                                  defaultValue={entry.title}
                                  required
                                  span
                                />
                                <TextAreaField
                                  label="Replacement body"
                                  name="body"
                                  required
                                  defaultValue={entry.body}
                                />
                                <div className="span-2">
                                  <SubmitButton small>Supersede</SubmitButton>
                                </div>
                              </form>
                              <hr className="hr" />
                              <form action={promoteKnowledgeAction} className="form-grid">
                                <input type="hidden" name="projectId" value={project.id} />
                                <input type="hidden" name="entryId" value={entry.id} />
                                <SelectField
                                  label="Passing verification as evidence"
                                  name="verificationId"
                                  required
                                  span
                                  placeholder={
                                    passedVerifications.length === 0
                                      ? "No passing verifications in this project yet"
                                      : undefined
                                  }
                                  options={passedVerifications.map((verification) => ({
                                    value: verification.id,
                                    label: `${verification.method} (${verification.kind}, ${verification.performedByType})`,
                                  }))}
                                  hint="Promotion to verified is human-only and evidence-backed."
                                />
                                <div className="span-2">
                                  <SubmitButton small>Mark verified</SubmitButton>
                                </div>
                              </form>
                              <hr className="hr" />
                              <form action={retractKnowledgeAction} className="form-grid">
                                <input type="hidden" name="projectId" value={project.id} />
                                <input type="hidden" name="entryId" value={entry.id} />
                                <TextField
                                  label="Retraction reason"
                                  name="reason"
                                  required
                                  span
                                />
                                <div className="span-2">
                                  <SubmitButton small tone="danger">
                                    Retract entry
                                  </SubmitButton>
                                </div>
                              </form>
                            </div>
                          </Disclosure>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </SectionCard>
        </div>

        <SectionCard
          title="Add knowledge"
          subtitle="Human-provided knowledge can be marked observed or provided. It cannot be self-verified."
        >
          <form action={addKnowledgeAction} className="form-grid">
            <input type="hidden" name="projectId" value={project.id} />
            <SelectField
              label="Kind"
              name="kind"
              defaultValue="known_behavior"
              options={KNOWLEDGE_KINDS.map((candidate) => ({
                value: candidate,
                label: titleCase(candidate),
              }))}
            />
            <SelectField
              label="Provenance"
              name="provenance"
              defaultValue="human_provided"
              options={[
                { value: "human_provided", label: "Human provided" },
                { value: "observed", label: "Observed" },
              ]}
            />
            <TextField label="Title" name="title" required span />
            <TextAreaField label="Body" name="body" required rows={4} />
            <TextField label="Tags (comma separated)" name="tags" span />
            <TextAreaField
              label="Attach to an issue"
              name="issueId"
              rows={1}
              hint="Optional. Paste an issue id (advanced)."
            />
            <div className="span-2">
              <SubmitButton>Record knowledge</SubmitButton>
            </div>
          </form>
          <div className="side-note" style={{ marginTop: 12 }}>
            Agent-authored entries arrive here as <strong>agent inferred</strong> or{" "}
            <strong>agent discovered</strong>. They never become human knowledge automatically.
          </div>
        </SectionCard>
      </div>
    </>
  );
}
