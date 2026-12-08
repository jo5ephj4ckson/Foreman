import { afterEach, describe, expect, it } from "vitest";
import { ValidationError } from "@/domain/errors";
import {
  OWNER,
  beginAuthorizedImplementation,
  claimImplementation,
  harness,
  makeIssue,
  makeProject,
  reachAcceptedDecision,
  tick,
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

function toAwaitingVerification(h: Harness) {
  const { foreman } = h;
  const project = makeProject(foreman);
  const issue = makeIssue(foreman, project.id);
  const decision = reachAcceptedDecision(foreman, issue.id);
  beginAuthorizedImplementation(foreman, issue.id, decision.id);
  claimImplementation(foreman, issue.id);
  return { project, issue };
}

describe("verification requirements", () => {
  it("requires evidence for a passing verification", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "manual_review",
        method: "Looks fine to me",
        result: "passed",
        performedByType: "human",
      }),
    ).toThrow(ValidationError);
  });

  it("does not accept evidence that predates the implementation claim", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Play the scenario",
      result: "passed",
      performedByType: "human",
      evidence: "Old build behaved correctly.",
    });
    tick(h, 5_000);
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "New build with the aquatic gate",
      claimStatus: "claimed_complete",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" });

    const verify = foreman.issues
      .availableTransitions("human", issue.id)
      .find((transition) => transition.id === "mark_verified");
    expect(verify?.allowed).toBe(false);
    expect(verify?.blockers.join(" ")).toMatch(/after the latest implementation claim/i);
  });

  it("blocks verification while a method's latest result is failing", () => {
    const h = setup();
    const { foreman } = h;
    const { issue } = toAwaitingVerification(h);

    tick(h, 1_000);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "passed",
      performedByType: "tool",
      evidence: "12 passed",
    });
    tick(h, 1_000);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "failed",
      performedByType: "tool",
      evidence: "1 failed: aquatic monster blocked from water",
    });
    tick(h, 1_000);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Replay the reported case",
      result: "passed",
      performedByType: "human",
      evidence: "Terrestrial monster stopped at the shoreline.",
    });

    const verify = foreman.issues
      .availableTransitions("human", issue.id)
      .find((transition) => transition.id === "mark_verified");
    expect(verify?.allowed).toBe(false);
    expect(verify?.blockers.join(" ")).toMatch(/failing/i);
  });

  it("records an agent verification separately and still requires human verification", () => {
    const h = setup();
    const { foreman } = h;
    const { project, issue } = toAwaitingVerification(h);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Independently verify the approved aquatic gate; make no changes.",
    });
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "verification",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "Replayed the scenario and read the diff.",
      reportedActions: ["read_project_data", "read_files", "run_tests"],
      findings: [
        {
          title: "Check passed",
          statement: "The aquatic gate behaves as approved in the tested scenario.",
          evidence: "Test run: movement 14 passed.",
        },
      ],
    });
    tick(h, 1_000);

    const agentCheck = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "agent_review",
      method: "Agent replay of the movement scenario",
      result: "passed",
      performedByType: "agent",
      agentRunId: run.id,
      evidence: "movement.test.ts: 14 passed; diff reviewed.",
    });
    expect(agentCheck.verification.performedByType).toBe("agent");
    expect(agentCheck.verification.performedById).toBe(agent.id);

    const verify = foreman.issues
      .availableTransitions("human", issue.id)
      .find((transition) => transition.id === "mark_verified");
    expect(verify?.allowed).toBe(false);
    expect(verify?.blockers.join(" ")).toMatch(/human verification/i);
  });

  it("refuses passing evidence from a simulated run", () => {
    const h = setup();
    const { foreman } = h;
    const { project, issue } = toAwaitingVerification(h);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Verify the change with independent checks and evidence.",
    });
    const simulated = foreman.agents.list().find((candidate) => candidate.providerKey === "mock")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: simulated.id,
      runKind: "verification",
    });
    expect(run.simulated).toBe(true);
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "Simulated verification completed.",
      reportedActions: ["read_project_data", "read_files", "run_tests"],
      reportedChanges: [],
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "agent_review",
        method: "Simulated check",
        result: "passed",
        performedByType: "agent",
        agentRunId: run.id,
        evidence: "Simulated pass.",
      }),
    ).toThrow(/simulated/i);
  });

  it("flags a failed verification when an agent claimed success", () => {
    const h = setup();
    const { foreman } = h;
    const { project, issue } = toAwaitingVerification(h);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Verify with independent evidence; do not fix anything.",
    });
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "verification",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "Everything passes.",
      reportedActions: ["read_project_data", "read_files", "run_tests"],
      reportedChanges: [],
    });

    tick(h, 1_000);
    const check = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "failed",
      performedByType: "tool",
      evidence: "1 failed: terrestrial monster entered water",
    });

    const flag = check.flags.find((candidate) => candidate.kind === "claim_vs_verification");
    expect(flag?.severity).toBe("advisory");
    expect(foreman.contradictions.list({ issueId: issue.id }).some((f) => f.kind === "claim_vs_verification")).toBe(
      true,
    );
  });

  it("re-checks verification at acceptance time", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);

    tick(h, 1_000);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Replay the scenario",
      result: "passed",
      performedByType: "human",
      evidence: "Reproduced and observed the corrected behavior.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" });
    expect(foreman.issues.get(issue.id).state).toBe("VERIFIED");

    // A later independent check fails: acceptance must re-evaluate evidence.
    tick(h, 1_000);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "failed",
      performedByType: "tool",
      evidence: "1 failed: terrestrial monster entered water",
    });

    const accept = foreman.issues
      .availableTransitions("human", issue.id)
      .find((transition) => transition.id === "accept");
    expect(accept?.allowed).toBe(false);
    expect(accept?.blockers.join(" ")).toMatch(/failing/i);
    expect(foreman.issues.get(issue.id).state).toBe("VERIFIED");
  });

  it("refuses new verification on a cancelled issue", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "cancel",
      reason: "Duplicate capture.",
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "manual_review",
        method: "Recheck",
        result: "passed",
        performedByType: "human",
        evidence: "No issue after all.",
      }),
    ).toThrow(/reopen/i);
  });

  it("keeps verification records append-only", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const { verification } = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Initial check",
      result: "passed",
      performedByType: "human",
      evidence: "Observed the expected behavior.",
    });

    expect(() =>
      foreman.db.prepare("UPDATE verifications SET result = 'failed' WHERE id = ?").run(verification.id),
    ).toThrow(/append-only/i);
    expect(() =>
      foreman.db.prepare("DELETE FROM verifications WHERE id = ?").run(verification.id),
    ).toThrow(/append-only/i);
  });
});
