import { afterEach, describe, expect, it } from "vitest";
import { InvalidTransitionError, ValidationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  beginAuthorizedImplementation,
  claimImplementation,
  completeAndAccept,
  harness,
  makeConstraint,
  makeIssue,
  makeProject,
  reachAcceptedDecision,
  startInvestigation,
  addRootCauseFinding,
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

describe("workflow state machine", () => {
  it("starts captured and requires triage, refusing to skip to implementation", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(issue.state).toBe("CAPTURED");
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "begin_implementation" }),
    ).toThrow(InvalidTransitionError);
    expect(foreman.issues.get(issue.id).state).toBe("CAPTURED");
  });

  it("only allows a human to advance the workflow", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.issues.transition(AGENT_ACTOR, { issueId: issue.id, transitionId: "triage" }),
    ).toThrow(InvalidTransitionError);

    const denial = foreman.audit
      .list({ issueId: issue.id, actions: ["issue.transition_denied"] })
      .at(0);
    expect(denial?.actorType).toBe("agent");
    expect(denial?.summary).toContain("human");
    expect(foreman.issues.get(issue.id).state).toBe("CAPTURED");
  });

  it("blocks START INVESTIGATION until investigation is explicitly authorized", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });

    const available = foreman.issues.availableTransitions("human", issue.id);
    const start = available.find((transition) => transition.id === "start_investigation");
    expect(start?.allowed).toBe(false);
    expect(start?.blockers.join(" ")).toMatch(/investigation authorization/i);

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "start_investigation" }),
    ).toThrow(/investigation authorization/i);
  });

  it("allows investigation once authorized and requires findings before FINDINGS_READY", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    startInvestigation(foreman, issue.id);
    expect(foreman.issues.get(issue.id).state).toBe("INVESTIGATING");

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "findings_ready" }),
    ).toThrow(/no findings/i);

    addRootCauseFinding(foreman, issue.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "findings_ready" });
    expect(foreman.issues.get(issue.id).state).toBe("FINDINGS_READY");
  });

  it("requires an accepted decision and an implementation authorization to authorize", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    startInvestigation(foreman, issue.id);
    addRootCauseFinding(foreman, issue.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "findings_ready" });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "send_for_decision" });

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "authorize_implementation" }),
    ).toThrow(/accepted decision/i);

    // An implementation authorization cannot be granted without an accepted decision.
    expect(() =>
      foreman.authorizations.grant(OWNER, {
        projectId: project.id,
        issueId: issue.id,
        scope: "implementation",
        statement: "Fix it now, the owner wants it done.",
      }),
    ).toThrow(/accepted decision/i);
  });

  it("refuses AWAITING_VERIFICATION until an implementation is claimed", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" }),
    ).toThrow(/implementation/i);

    claimImplementation(foreman, issue.id);
    expect(foreman.issues.get(issue.id).state).toBe("AWAITING_VERIFICATION");
  });

  it("does not equate an agent's success claim with verification", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "implementation",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "Implemented the aquatic gate and everything passes.",
      reportedActions: ["read_project_data", "read_files", "modify_files"],
      reportedChanges: ["src/movement/resolver.ts"],
      findings: [
        {
          title: "Gate implemented",
          statement: "Water entry now requires the aquatic trait.",
          confidence: "high",
        },
      ],
    });
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      agentRunId: run.id,
      summary: "Added the aquatic gate",
      changedScope: ["src/movement/resolver.ts"],
      claimStatus: "claimed_complete",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" });

    expect(foreman.issues.get(issue.id).state).toBe("AWAITING_VERIFICATION");

    const available = foreman.issues.availableTransitions("human", issue.id);
    const verify = available.find((transition) => transition.id === "mark_verified");
    expect(verify?.allowed).toBe(false);
    expect(verify?.blockers.join(" ")).toMatch(/no verification/i);

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" }),
    ).toThrow(InvalidTransitionError);
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "accept" }),
    ).toThrow(InvalidTransitionError);
  });

  it("requires human verification when the issue demands it", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);

    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "passed",
      performedByType: "tool",
      evidence: "vitest: 12 passed",
    });

    const available = foreman.issues.availableTransitions("human", issue.id);
    const verify = available.find((transition) => transition.id === "mark_verified");
    expect(verify?.allowed).toBe(false);
    expect(verify?.blockers.join(" ")).toMatch(/human verification/i);

    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Walk a terrestrial monster into water",
      result: "passed",
      performedByType: "human",
      evidence: "Monster stopped at the shoreline; aquatic actors still enter water.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" });
    expect(foreman.issues.get(issue.id).state).toBe("VERIFIED");
  });

  it("requires human acceptance after verification", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Replay the scenario",
      result: "passed",
      performedByType: "human",
      evidence: "Reproduced and observed the corrected behavior.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" });

    expect(() =>
      foreman.issues.transition(AGENT_ACTOR, { issueId: issue.id, transitionId: "accept" }),
    ).toThrow(InvalidTransitionError);
    expect(foreman.issues.get(issue.id).state).toBe("VERIFIED");

    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "accept" });
    expect(foreman.issues.get(issue.id).state).toBe("ACCEPTED");
  });

  it("blocks progress while a blocking contradiction flag is open", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    makeConstraint(foreman, project.id);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    const flag = foreman.contradictions.flag(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      kind: "manual",
      severity: "blocking",
      summary: "The proposed change may allow all monsters into water",
    });
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Added an aquatic gate to the movement resolver",
      changedScope: ["src/movement/resolver.ts"],
      claimStatus: "claimed_complete",
    });

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" }),
    ).toThrow(/blocking/i);

    foreman.contradictions.resolve(OWNER, flag.id, {
      status: "resolved",
      note: "Reviewed the diff; the aquatic trait check is correct.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" });
    expect(foreman.issues.get(issue.id).state).toBe("AWAITING_VERIFICATION");
  });

  it("records a reason and returns to the previous state on unblock", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "block" }),
    ).toThrow(ValidationError);

    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "block",
      reason: "Waiting on a save file from the owner to reproduce.",
    });
    const blocked = foreman.issues.get(issue.id);
    expect(blocked.state).toBe("BLOCKED");
    expect(blocked.blockedFromState).toBe("NEEDS_INVESTIGATION");
    expect(blocked.blockedReason).toMatch(/save file/);

    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "unblock",
      reason: "Save file received.",
    });
    const unblocked = foreman.issues.get(issue.id);
    expect(unblocked.state).toBe("NEEDS_INVESTIGATION");
    expect(unblocked.blockedFromState).toBeNull();
    expect(unblocked.blockedReason).toBeNull();
  });

  it("reopens accepted work with a reason and requires fresh authority", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const { decision } = completeAndAccept(foreman, issue.id);
    expect(foreman.issues.get(issue.id).state).toBe("ACCEPTED");

    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "reopen",
      reason: "A regression appeared after acceptance.",
    });
    expect(foreman.issues.get(issue.id).state).toBe("REOPENED");

    const reauthorize = foreman.issues
      .availableTransitions("human", issue.id)
      .find((transition) => transition.id === "reauthorize");
    expect(reauthorize?.allowed).toBe(false);
    expect(reauthorize?.blockers.join(" ")).toMatch(/implementation authorization/i);

    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "implementation",
      statement: "Fix the regression within the previously accepted direction.",
      decisionId: decision.id,
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "reauthorize" });
    expect(foreman.issues.get(issue.id).state).toBe("AUTHORIZED");

    const history = foreman.issues.history(issue.id);
    expect(history.map((transition) => `${transition.fromState}->${transition.toState}`)).toContain(
      "ACCEPTED->REOPENED",
    );
  });

  it("refuses to reopen cancelled work", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "cancel",
      reason: "Duplicate of another capture.",
    });
    expect(foreman.issues.get(issue.id).state).toBe("CANCELLED");
    expect(() =>
      foreman.issues.transition(OWNER, {
        issueId: issue.id,
        transitionId: "reopen",
        reason: "Not actually a duplicate.",
      }),
    ).toThrow(InvalidTransitionError);
  });

  it("rejects termination without a recorded verified state", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "accept" }),
    ).toThrow(InvalidTransitionError);
  });
});
