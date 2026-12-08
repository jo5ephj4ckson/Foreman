import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_ACTOR,
  OWNER,
  harness,
  makeConstraint,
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

describe("audit trail", () => {
  it("records significant actions with actor and entity", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    makeConstraint(foreman, project.id);

    const actions = new Set(foreman.audit.list({ projectId: project.id }).map((event) => event.action));
    expect(actions.has("project.created")).toBe(true);
    expect(actions.has("constraint.added")).toBe(true);

    const created = foreman.audit.list({ projectId: project.id, actions: ["project.created"] }).at(0);
    expect(created?.actorType).toBe("human");
    expect(created?.entityType).toBe("project");
    expect(created?.entityId).toBe(project.id);
    // The event has no column for human owner identity beyond the actor id.
    expect(created?.actorId).toBe(OWNER.id);
  });

  it("captures before and after state on transitions", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });

    const event = foreman.audit
      .list({ issueId: issue.id, actions: ["issue.state_changed"] })
      .at(0);
    expect(event?.before).toMatchObject({ state: "CAPTURED" });
    expect(event?.after).toMatchObject({ state: "NEEDS_INVESTIGATION" });
    expect(event?.summary).toContain("CAPTURED → NEEDS_INVESTIGATION");
    expect(event?.metadata).toMatchObject({ definitionId: "triage" });
  });

  it("records denied transitions instead of hiding them", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.issues.transition(AGENT_ACTOR, { issueId: issue.id, transitionId: "triage" }),
    ).toThrow();

    const denial = foreman.audit
      .list({ issueId: issue.id, actions: ["issue.transition_denied"] })
      .at(0);
    expect(denial).toBeDefined();
    expect(denial?.actorType).toBe("agent");
    expect(JSON.stringify(denial?.metadata)).toContain("triage");
  });

  it("records delegation evidence: package, dispatch, result and authorization", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    startInvestigation(foreman, issue.id);
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run, taskPackage } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "investigation",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "partial",
      claimSummary: "Found the resolver but not the trigger.",
      reportedActions: ["read_project_data", "read_files"],
      findings: [{ title: "Resolver is shared", statement: "Movement resolution is shared by all actors." }],
    });

    const events = foreman.audit.list({ issueId: issue.id });
    const actions = events.map((event) => event.action);
    expect(actions).toContain("authorization.granted");
    expect(actions).toContain("agent_run.prepared");
    expect(actions).toContain("agent_run.dispatched");
    expect(actions).toContain("agent_run.result_recorded");
    expect(actions).toContain("finding.added");

    const prepared = events.find((event) => event.action === "agent_run.prepared");
    expect(prepared?.after).toMatchObject({
      agentId: agent.id,
      runKind: "investigation",
      taskPackageId: taskPackage.id,
    });
    expect(taskPackage.instructions).toContain("Authorization boundary");
    expect(JSON.stringify(events)).toContain(run.id);
  });

  it("is append-only at the database level", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const event = foreman.audit.list({ projectId: project.id }).at(0)!;

    expect(() =>
      foreman.db.prepare("UPDATE activity_events SET summary = 'rewritten' WHERE id = ?").run(event.id),
    ).toThrow(/append-only/i);
    expect(() =>
      foreman.db.prepare("DELETE FROM activity_events WHERE id = ?").run(event.id),
    ).toThrow(/append-only/i);
    expect(foreman.audit.list({ projectId: project.id }).at(0)?.summary).toBe(event.summary);
  });

  it("keeps an immutable transition history with reasons", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "block",
      reason: "Owner must supply a reproduction save file.",
    });

    const history = foreman.issues.history(issue.id);
    expect(history).toHaveLength(2);
    expect(history[1].reason).toMatch(/reproduction/);
    expect(history[1].guardSummary.every((check) => typeof check.ok === "boolean")).toBe(true);

    const transition = history[0];
    expect(() =>
      foreman.db.prepare("UPDATE issue_transitions SET to_state = 'ACCEPTED' WHERE id = ?").run(transition.id),
    ).toThrow(/append-only/i);
  });

  it("returns newest events first and filters by action and issue", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });

    const events = foreman.audit.list({ projectId: project.id });
    expect(events.length).toBeGreaterThanOrEqual(2);
    for (let index = 1; index < events.length; index += 1) {
      expect(events[index - 1].createdAt >= events[index].createdAt).toBe(true);
    }

    const onlyIssue = foreman.audit.list({ issueId: issue.id });
    expect(onlyIssue.every((event) => event.issueId === issue.id)).toBe(true);
    expect(foreman.audit.distinctActions(project.id)).toContain("issue.created");
    expect(foreman.audit.count(project.id)).toBeGreaterThan(0);
  });
});
