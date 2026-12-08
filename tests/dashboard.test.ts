import { afterEach, describe, expect, it } from "vitest";
import {
  OWNER,
  completeAndAccept,
  tick,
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

describe("dashboard attention queue", () => {
  it("surfaces captured issues as requiring triage", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    makeIssue(foreman, project.id);

    const view = foreman.dashboard.project(project.id);
    expect(view.counts.CAPTURED).toBe(1);
    expect(view.attention).toHaveLength(1);
    expect(view.attention[0].reasons.join(" ")).toMatch(/triage/i);
    expect(view.attention[0].highPriority).toBe(false);
  });

  it("shows work awaiting authorization, verification and attention", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    completeAndAccept(foreman, issue.id);
    const second = makeIssue(foreman, project.id, { title: "A second reported defect" });
    const decisionIssue = makeIssue(foreman, project.id, { title: "A third reported defect" });
    startInvestigation(foreman, decisionIssue.id);

    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: decisionIssue.id,
      agentId: agent.id,
      runKind: "investigation",
    });
    foreman.runs.dispatch(OWNER, run.id);

    const view = foreman.dashboard.project(project.id);
    expect(view.counts.ACCEPTED).toBe(1);
    expect(view.counts.CAPTURED).toBe(1);
    expect(view.counts.INVESTIGATING).toBe(1);
    expect(view.attention.map((item) => item.issueId)).toContain(second.id);
    expect(view.activeRuns.some((active) => active.runId === run.id && active.status === "dispatched")).toBe(true);
    expect(view.recentCompletions.map((completed) => completed.id)).toContain(issue.id);
  });

  it("shows an issue as awaiting authorization when its only grant has expired", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Read the movement code only. Expires shortly.",
      expiresAt: "2026-01-01T09:00:01.000Z",
    });
    tick(h, 5_000);

    const view = foreman.dashboard.project(project.id);
    expect(view.awaitingAuthorization.map((candidate) => candidate.id)).toContain(issue.id);
    const item = view.attention.find((candidate) => candidate.issueId === issue.id);
    expect(item?.reasons.join(" ")).toMatch(/grant read-only investigation/i);
  });

  it("makes blocked work high priority and includes the reason", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "block",
      reason: "Owner must supply the save file.",
    });

    const view = foreman.dashboard.project(project.id);
    expect(view.counts.BLOCKED).toBe(1);
    const item = view.attention.find((candidate) => candidate.issueId === issue.id);
    expect(item?.highPriority).toBe(true);
    expect(item?.reasons.join(" ")).toMatch(/save file/i);
    expect(view.blocked).toHaveLength(1);
  });

  it("counts blocking flags separately and reports verification queues", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    completeAndAccept(foreman, issue.id);
    const verificationIssue = makeIssue(foreman, project.id, { title: "Needs verification" });
    const decisionIssue = makeIssue(foreman, project.id, { title: "Needs a decision" });
    // Drive to AWAITING_VERIFICATION using the full happy path, then reopen only the first.
    completeAndAccept(foreman, decisionIssue.id);
    foreman.issues.transition(OWNER, {
      issueId: decisionIssue.id,
      transitionId: "reopen",
      reason: "Regression reported after acceptance.",
    });
    foreman.contradictions.flag(OWNER, {
      projectId: project.id,
      issueId: verificationIssue.id,
      kind: "manual",
      severity: "blocking",
      summary: "Possible conflict with a non-negotiable constraint",
    });

    const view = foreman.dashboard.project(project.id);
    expect(view.blockingFlags).toHaveLength(1);
    const overview = foreman.dashboard.overview();
    expect(overview.totals.projects).toBe(1);
    expect(overview.totals.blockingFlags).toBe(1);
    expect(overview.totals.attention).toBe(view.attention.length);
    expect(overview.activity.length).toBeGreaterThan(0);
  });

  it("reports recent failed verifications as failures", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "failed",
      performedByType: "tool",
      evidence: "1 failed",
    });

    const view = foreman.dashboard.project(project.id);
    expect(view.recentFailures.some((failure) => failure.label.includes("Verification failed"))).toBe(true);
  });
});
