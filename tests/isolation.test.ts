import { afterEach, describe, expect, it } from "vitest";
import { NotFoundError } from "@/domain/errors";
import {
  OWNER,
  harness,
  makeIssue,
  makeProject,
  startInvestigation,
  type Harness,
} from "./support/fixtures";

let active: Harness[] = [];
function setup() {
  const h = harness();
  active.push(h);
  return h;
}
afterEach(() => {
  for (const h of active) h.close();
  active = [];
});

function projectWithSecrets(foreman: Harness["foreman"], name: string, secret: string) {
  const project = makeProject(foreman, { name });
  foreman.projects.addConstraint(OWNER, {
    projectId: project.id,
    statement: `CONSTRAINT-${secret}: the ${name} world must never share state with another project.`,
  });
  foreman.knowledge.add(OWNER, {
    projectId: project.id,
    kind: "reference",
    title: `REFERENCE-${secret}`,
    body: `Authoritative reference only for ${name}: ${secret}.`,
    provenance: "human_provided",
  });
  foreman.failures.record(OWNER, {
    projectId: project.id,
    title: `FAILURE-${secret}`,
    approach: `Try the ${secret} shortcut in ${name}.`,
    whyFailed: `The ${secret} shortcut broke ${name} state.`,
  });
  return project;
}

describe("project isolation", () => {
  it("refuses to link a decision to an issue from another project", () => {
    const { foreman } = setup();
    const first = makeProject(foreman, { name: "Tidefall" });
    const second = makeProject(foreman, { name: "Harborlight" });
    const secondIssue = makeIssue(foreman, second.id);

    expect(() =>
      foreman.decisions.propose(OWNER, {
        projectId: first.id,
        issueId: secondIssue.id,
        title: "Cross-project decision",
        context: "This should not be allowed to cross project boundaries.",
        decision: "Do it anyway.",
      }),
    ).toThrow(NotFoundError);
  });

  it("refuses an authorization that names an issue from another project", () => {
    const { foreman } = setup();
    const first = makeProject(foreman, { name: "Tidefall" });
    const second = makeProject(foreman, { name: "Harborlight" });
    const secondIssue = makeIssue(foreman, second.id);

    expect(() =>
      foreman.authorizations.grant(OWNER, {
        projectId: first.id,
        issueId: secondIssue.id,
        scope: "investigation",
        statement: "Investigate another project's issue by mistake.",
      }),
    ).toThrow(NotFoundError);
  });

  it("keeps knowledge lists scoped to one project", () => {
    const { foreman } = setup();
    const first = projectWithSecrets(foreman, "Tidefall", "ALPHA");
    const second = projectWithSecrets(foreman, "Harborlight", "BETA");

    const firstEntries = foreman.knowledge.list(first.id);
    const secondEntries = foreman.knowledge.list(second.id);
    expect(firstEntries.every((entry) => entry.projectId === first.id)).toBe(true);
    expect(secondEntries.every((entry) => entry.projectId === second.id)).toBe(true);
    expect(firstEntries.map((entry) => entry.title).join(" ")).not.toContain("BETA");
    expect(secondEntries.map((entry) => entry.title).join(" ")).not.toContain("ALPHA");
  });

  it("keeps audit history scoped to one project", () => {
    const { foreman } = setup();
    const first = projectWithSecrets(foreman, "Tidefall", "ALPHA");
    const second = projectWithSecrets(foreman, "Harborlight", "BETA");

    const firstEvents = foreman.audit.list({ projectId: first.id });
    expect(firstEvents.length).toBeGreaterThan(0);
    expect(firstEvents.every((event) => event.projectId === first.id)).toBe(true);
    expect(JSON.stringify(firstEvents)).not.toContain("BETA");
    expect(foreman.audit.list({ projectId: second.id }).length).toBeGreaterThan(0);
  });

  it("builds a task package only from the issue's own project", () => {
    const { foreman } = setup();
    const first = projectWithSecrets(foreman, "Tidefall", "ALPHA");
    projectWithSecrets(foreman, "Harborlight", "BETA");
    const issue = makeIssue(foreman, first.id);
    startInvestigation(foreman, issue.id);
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;

    const { taskPackage } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "investigation",
    });

    expect(taskPackage.renderedText).toContain("ALPHA");
    expect(taskPackage.renderedText).not.toContain("BETA");
    expect(taskPackage.renderedText).not.toContain("Harborlight");
    expect(taskPackage.projectId).toBe(first.id);
  });

  it("keeps the dashboard project-scoped", () => {
    const { foreman } = setup();
    const first = makeProject(foreman, { name: "Tidefall" });
    const second = makeProject(foreman, { name: "Harborlight" });
    makeIssue(foreman, first.id, { title: "Tidefall-only issue" });
    const secondIssue = makeIssue(foreman, second.id, { title: "Harborlight-only issue" });
    foreman.issues.transition(OWNER, { issueId: secondIssue.id, transitionId: "triage" });

    const view = foreman.dashboard.project(first.id);
    expect(view.project.name).toBe("Tidefall");
    expect(view.attention.every((item) => item.projectId === first.id)).toBe(true);
    expect(JSON.stringify(view)).not.toContain("Harborlight-only issue");
  });
});
