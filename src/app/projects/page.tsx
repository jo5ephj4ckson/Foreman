import Link from "next/link";
import { PROJECT_TYPES } from "@/domain/types";
import { getForeman } from "@/services";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDate, pluralize, titleCase, truncate } from "@/lib/format";
import { Badge, EmptyState, Notice, PageHeader, SectionCard } from "@/components/ui";
import { SelectField, SubmitButton, TextAreaField, TextField } from "@/components/fields";
import { createProjectAction } from "@/server/actions/projects";

export default async function ProjectsPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const params = await searchParams;
  const notice = readNotice(params);
  const foreman = getForeman();
  const projects = foreman.projects.list();

  const rows = projects.map((project) => {
    const counts = foreman.issues.stateCounts(project.id);
    const view = foreman.dashboard.project(project.id);
    return {
      project,
      issues: Object.values(counts).reduce((total, count) => total + count, 0),
      attention: view.attention.length,
      accepted: counts.ACCEPTED,
      constraints: foreman.projects.activeConstraints(project.id).length,
    };
  });

  return (
    <>
      <PageHeader
        eyebrow="Portfolio"
        title="Projects"
        description="Each project has its own mission, constraints, memory and authority record. Nothing crosses between projects."
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="columns">
        <div className="stack">
          <SectionCard
            title="Project register"
            subtitle={`${pluralize(projects.length, "active project")}. Archived projects are hidden.`}
            flush
          >
            {rows.length === 0 ? (
              <EmptyState title="No projects yet">
                Create a project and record its mission before capturing any work.
              </EmptyState>
            ) : (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Type</th>
                      <th>Issues</th>
                      <th>Attention</th>
                      <th>Constraints</th>
                      <th>Accepted</th>
                      <th>Created</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ project, issues, attention, accepted, constraints }) => (
                      <tr key={project.id}>
                        <td>
                          <div className="issue-cell">
                            <Link href={`/projects/${project.id}`}>{project.name}</Link>
                            <span className="faint small">{truncate(project.mission, 110)}</span>
                          </div>
                        </td>
                        <td>
                          <Badge>{project.projectType}</Badge>
                        </td>
                        <td className="num">{issues}</td>
                        <td className="num">
                          {attention > 0 ? <Badge tone="warn">{attention}</Badge> : "0"}
                        </td>
                        <td className="num">{constraints}</td>
                        <td className="num">{accepted}</td>
                        <td className="faint small nowrap">{formatDate(project.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>

        <SectionCard
          title="Create a project"
          subtitle="The mission is a human statement and is never inferred."
        >
          <form action={createProjectAction} className="form-grid">
            <TextField label="Project name" name="name" required span placeholder="Tidefall" />
            <TextAreaField
              label="Mission"
              name="mission"
              required
              rows={4}
              placeholder="What is this project for? What must remain true?"
              hint="Recorded as human-provided project intent."
            />
            <SelectField
              label="Project type"
              name="projectType"
              defaultValue="software"
              options={PROJECT_TYPES.map((type) => ({
                value: type,
                label: titleCase(type),
              }))}
            />
            <TextField label="Authoritative repository" name="repoReference" placeholder="owner/repo or path" />
            <TextAreaField
              label="Description"
              name="description"
              rows={3}
              placeholder="Optional context about the project."
            />
            <div className="span-2">
              <SubmitButton>Create project</SubmitButton>
            </div>
          </form>
          <div className="side-note" style={{ marginTop: 14 }}>
            Projects are independent. Foreman rejects links between a project's issues, decisions,
            authorizations and another project's records.
          </div>
        </SectionCard>
      </div>
    </>
  );
}
