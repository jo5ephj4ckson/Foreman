import { afterEach, describe, expect, it } from "vitest";
import { AuthorizationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  addRootCauseFinding,
  beginAuthorizedImplementation,
  claimImplementation,
  harness,
  makeIssue,
  makeProject,
  reachAcceptedDecision,
  startInvestigation,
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

function manualAgent(foreman: Harness["foreman"]) {
  const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual");
  if (!agent) throw new Error("manual agent missing");
  return agent;
}

describe("evidence and authority integrity", () => {
  it("does not let an agent supersede human project knowledge", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const entry = foreman.knowledge.add(OWNER, {
      projectId: project.id,
      kind: "known_behavior",
      title: "Terrestrial monsters stay on land",
      body: "Only the explicit exception list may traverse deep water.",
      provenance: "human_provided",
    });

    expect(() =>
      foreman.knowledge.supersede(AGENT_ACTOR, entry.id, {
        title: "Agent rewrite",
        body: "The agent decided that all monsters may swim.",
      }),
    ).toThrow(AuthorizationError);
    expect(foreman.knowledge.get(entry.id).status).toBe("active");

    const replacement = foreman.knowledge.supersede(OWNER, entry.id, {
      title: "Terrestrial monsters stay on land (clarified)",
      body: "Only the explicit exception list may traverse deep water; everything else is terrestrial.",
      provenance: "human_provided",
    });
    expect(replacement.supersedesId).toBe(entry.id);
    expect(foreman.knowledge.get(entry.id).status).toBe("superseded");
  });

  it("refuses agent verification evidence from a prepared or dispatched run", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Independently re-check the claimed fix. Do not change the project.",
    });

    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "verification",
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "agent_review",
        method: "Independent replay",
        result: "passed",
        performedByType: "agent",
        agentRunId: run.id,
        evidence: "The agent said it checked the shoreline behavior.",
      }),
    ).toThrow(/recorded result/i);

    foreman.runs.dispatch(OWNER, run.id);
    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "agent_review",
        method: "Independent replay",
        result: "passed",
        performedByType: "agent",
        agentRunId: run.id,
        evidence: "Dispatched but never returned.",
      }),
    ).toThrow(/recorded result/i);

    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "Replayed the shoreline case and attached the command output.",
      rawResult: "Terrestrial monster stopped at the shoreline.",
    });

    const { verification } = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "agent_review",
      method: "Independent replay",
      result: "passed",
      performedByType: "agent",
      agentRunId: run.id,
      evidence: "Recorded run output: terrestrial monster stopped at the shoreline.",
    });
    expect(verification.result).toBe("passed");
  });

  it("refuses an implementation claim that cites a non-implementation run", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "review",
      statement: "Review the approach and report risks. Do not modify the project.",
    });

    const agent = manualAgent(foreman);
    const review = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "review",
    });
    foreman.runs.dispatch(OWNER, review.run.id);
    foreman.runs.recordResult(OWNER, review.run.id, {
      claim: "succeeded",
      claimSummary: "Reviewed the approach and found no issue.",
      rawResult: "No issue found.",
    });

    expect(() =>
      foreman.implementations.record(OWNER, {
        issueId: issue.id,
        agentRunId: review.run.id,
        summary: "Reviewed the resolver and called it implemented",
        claimStatus: "claimed_complete",
      }),
    ).toThrow(/implementation run/i);

    const implementation = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "implementation",
    });
    foreman.runs.dispatch(OWNER, implementation.run.id);
    foreman.runs.recordResult(OWNER, implementation.run.id, {
      claim: "succeeded",
      claimSummary: "Added the aquatic gate and reported the changed file.",
      rawResult: "Changed src/movement/resolver.ts.",
      reportedActions: ["read_project_data", "read_files", "modify_files"],
      reportedChanges: ["src/movement/resolver.ts"],
    });

    const recorded = foreman.implementations.record(OWNER, {
      issueId: issue.id,
      agentRunId: implementation.run.id,
      summary: "Gate water traversal on the aquatic trait",
      claimStatus: "claimed_complete",
    });
    expect(recorded.implementation.agentRunId).toBe(implementation.run.id);
  });

  it("rejects an artifact that links a run from another project", () => {
    const { foreman } = setup();
    const first = makeProject(foreman, { name: "First project" });
    const second = makeProject(foreman, { name: "Second project" });
    const firstIssue = makeIssue(foreman, first.id);
    const secondIssue = makeIssue(foreman, second.id, { title: "Second project issue" });
    startInvestigation(foreman, firstIssue.id);
    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: firstIssue.id,
      agentId: agent.id,
      runKind: "investigation",
    });

    expect(() =>
      foreman.artifacts.attach(OWNER, {
        projectId: second.id,
        issueId: secondIssue.id,
        agentRunId: run.id,
        name: "Cross-project leak",
        kind: "link",
        reference: "https://example.test/leak",
      }),
    ).toThrow(/another project/i);

    const artifact = foreman.artifacts.attach(OWNER, {
      projectId: first.id,
      issueId: firstIssue.id,
      agentRunId: run.id,
      name: "Investigation run reference",
      kind: "link",
      reference: "run://" + run.id,
    });
    expect(artifact.projectId).toBe(first.id);
  });

  it("only moves to verification when the latest implementation is claimed complete", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Partial implementation: resolver updated, tests missing",
      claimStatus: "claimed_partial",
    });
    const transition = foreman.issues
      .availableTransitions("human", issue.id)
      .find((candidate) => candidate.id === "claim_complete");
    expect(transition?.allowed).toBe(false);
    expect(transition?.blockers.join(" ")).toMatch(/partial/i);
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" }),
    ).toThrow(/partial/i);

    tick(h);
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Complete implementation with the missing test",
      claimStatus: "claimed_complete",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" });
    expect(foreman.issues.get(issue.id).state).toBe("AWAITING_VERIFICATION");
  });

  it("closes active grants on acceptance so reopened work needs new authority", () => {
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
      evidence: "Terrestrial monster stopped at the shoreline.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "accept" });

    const implementationGrant = foreman.authorizations
      .listForIssue(issue.id)
      .find((authorization) => authorization.scope === "implementation");
    expect(implementationGrant?.status).toBe("revoked");
    expect(implementationGrant?.revokedReason).toMatch(/VERIFIED|ACCEPTED/);
    expect(
      foreman.audit
        .list({ issueId: issue.id, actions: ["authorization.auto_closed"] })
        .length,
    ).toBeGreaterThan(0);

    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "reopen",
      reason: "A regression appeared after acceptance.",
    });
    expect(foreman.issues.get(issue.id).state).toBe("REOPENED");
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "reauthorize" }),
    ).toThrow(/implementation authorization/i);

    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "implementation",
      statement: "Fix the regression within the previously accepted direction.",
      decisionId: decision.id,
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "reauthorize" });
    expect(foreman.issues.get(issue.id).state).toBe("AUTHORIZED");
  });

  it("does not dispatch an implementation package before implementation begins", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "implementation",
      statement: "Implement the accepted direction in the movement layer only.",
      decisionId: decision.id,
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "authorize_implementation" });
    expect(foreman.issues.get(issue.id).state).toBe("AUTHORIZED");

    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "implementation",
    });
    expect(() => foreman.runs.dispatch(OWNER, run.id)).toThrow(/cannot be dispatched while the issue is AUTHORIZED/i);

    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "begin_implementation" });
    const dispatched = foreman.runs.dispatch(OWNER, run.id);
    expect(dispatched.status).toBe("dispatched");
  });

  it("refuses a passing agent verification when the run claimed failure", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Independently re-check the claimed fix. Do not change the project.",
    });

    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "verification",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "failed",
      claimSummary: "The check failed: a terrestrial monster still entered water.",
      rawResult: "FAIL: monster entered water.",
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "agent_review",
        method: "Independent replay",
        result: "passed",
        performedByType: "agent",
        agentRunId: run.id,
        evidence: "A passing claim despite the failed run.",
      }),
    ).toThrow(/agent claim was “failed”/i);

    const { verification } = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "agent_review",
      method: "Independent replay",
      result: "failed",
      performedByType: "agent",
      agentRunId: run.id,
      evidence: "Run output: the monster entered water.",
    });
    expect(verification.result).toBe("failed");
  });

  it("refuses to attach a verification to a run completed before the latest implementation", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "verification",
      statement: "Independently re-check the first implementation. Do not change the project.",
    });

    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "verification",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "succeeded",
      claimSummary: "First verification run completed.",
      rawResult: "First check passed.",
    });

    tick(h, 5_000);
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Reworked the implementation after the first check",
      claimStatus: "claimed_complete",
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: issue.id,
        kind: "agent_review",
        method: "Old run reuse",
        result: "passed",
        performedByType: "agent",
        agentRunId: run.id,
        evidence: "Old run output reused for new work.",
      }),
    ).toThrow(/before the latest implementation/i);
  });

  it("treats the later implementation claim as latest even in the same millisecond", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);

    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Complete implementation recorded first",
      claimStatus: "claimed_complete",
    });
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Then a partial implementation recorded in the same millisecond",
      claimStatus: "claimed_partial",
    });

    const transition = foreman.issues
      .availableTransitions("human", issue.id)
      .find((candidate) => candidate.id === "claim_complete");
    expect(transition?.allowed).toBe(false);
    expect(transition?.blockers.join(" ")).toMatch(/partial/i);
  });

  it("blocks mark_verified when the latest implementation claim is partial", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Only part of the accepted change was implemented",
      claimStatus: "claimed_partial",
    });

    const transition = foreman.issues
      .availableTransitions("human", issue.id)
      .find((candidate) => candidate.id === "mark_verified");
    expect(transition?.allowed).toBe(false);
    expect(transition?.blockers.join(" ")).toMatch(/partial/i);
  });

  it("treats an immediately recorded implementation as newer than an earlier verification", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    claimImplementation(foreman, issue.id);
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Replay the first attempt",
      result: "passed",
      performedByType: "human",
      evidence: "The first attempt passed the scenario.",
    });

    // No tick: the service clock still has to order this after the verification.
    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Reworked after the passing check",
      claimStatus: "claimed_complete",
    });

    const transition = foreman.issues
      .availableTransitions("human", issue.id)
      .find((candidate) => candidate.id === "mark_verified");
    expect(transition?.allowed).toBe(false);
    expect(transition?.blockers.join(" ")).toMatch(/after the latest implementation/i);
  });

  it("keeps a later failed check for the same method visible in the same millisecond", () => {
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
      evidence: "All movement tests passed.",
    });
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "failed",
      performedByType: "tool",
      evidence: "A rerun found the terrestrial traversal regression.",
    });

    const transition = foreman.issues
      .availableTransitions("human", issue.id)
      .find((candidate) => candidate.id === "mark_verified");
    expect(transition?.allowed).toBe(false);
    expect(transition?.blockers.join(" ")).toMatch(/failing/i);
  });

  it("closes grants on VERIFIED so reopening needs fresh authority", () => {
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
      evidence: "Terrestrial monster stopped at the shoreline.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "mark_verified" });
    expect(foreman.issues.get(issue.id).state).toBe("VERIFIED");
    expect(
      foreman.authorizations
        .listForIssue(issue.id)
        .filter((authorization) => authorization.status === "active")
        .length,
    ).toBe(0);

    foreman.issues.transition(OWNER, {
      issueId: issue.id,
      transitionId: "reopen",
      reason: "A new regression needs investigation.",
    });
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "reauthorize" }),
    ).toThrow(/implementation authorization/i);

    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "implementation",
      statement: "Fix the regression under the previously accepted direction.",
      decisionId: decision.id,
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "reauthorize" });
    expect(foreman.issues.get(issue.id).state).toBe("AUTHORIZED");
  });

  it("rejects a human verification that links another project's run", () => {
    const { foreman } = setup();
    const first = makeProject(foreman, { name: "First verification project" });
    const second = makeProject(foreman, { name: "Second verification project" });
    const firstIssue = makeIssue(foreman, first.id);
    const secondIssue = makeIssue(foreman, second.id, { title: "Second issue for verification" });
    startInvestigation(foreman, firstIssue.id);
    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: firstIssue.id,
      agentId: agent.id,
      runKind: "investigation",
    });

    expect(() =>
      foreman.verifications.record(OWNER, {
        issueId: secondIssue.id,
        kind: "manual_review",
        method: "Cross-project evidence link",
        result: "passed",
        performedByType: "human",
        agentRunId: run.id,
        evidence: "Looked at a run from another project.",
      }),
    ).toThrow(/another project/i);
  });

  it("flags an implementation claim that cites a failed implementation run", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    const agent = manualAgent(foreman);
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "implementation",
    });
    foreman.runs.dispatch(OWNER, run.id);
    foreman.runs.recordResult(OWNER, run.id, {
      claim: "failed",
      claimSummary: "The implementation run failed before changing anything.",
      rawResult: "FAILED: resolver change did not apply.",
    });

    const recorded = foreman.implementations.record(OWNER, {
      issueId: issue.id,
      agentRunId: run.id,
      summary: "Human asserted completion despite the failed run",
      claimStatus: "claimed_complete",
    });
    expect(
      recorded.flags.some(
        (flag) => flag.severity === "advisory" && flag.summary.includes("agent claim was “failed”"),
      ),
    ).toBe(true);
  });

  it("lets a human refute a finding and removes its knowledge from active memory", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const finding = addRootCauseFinding(foreman, issue.id);
    const knowledge = foreman.knowledge
      .list(project.id, { kinds: ["investigation_finding"] })
      .find((entry) => entry.sourceId === finding.id);
    expect(knowledge).toBeDefined();

    expect(() =>
      foreman.findings.setStatus(AGENT_ACTOR, finding.id, {
        status: "refuted",
        reason: "The agent disagrees with its own finding.",
      }),
    ).toThrow(AuthorizationError);

    foreman.findings.setStatus(OWNER, finding.id, {
      status: "refuted",
      reason: "The resolver trace showed the opposite path.",
    });
    expect(foreman.findings.listForIssue(issue.id)).toHaveLength(0);
    expect(foreman.knowledge.get(knowledge!.id).status).toBe("retracted");
    expect(
      foreman.audit
        .list({ issueId: issue.id, actions: ["finding.refuted"] })
        .at(0)?.actorType,
    ).toBe("human");
  });

  it("records who disabled an agent and the required reason", () => {
    const { foreman } = setup();
    const agent = manualAgent(foreman);
    foreman.agents.setEnabled(OWNER, agent.id, false, "Pausing manual execution during review.");
    const event = foreman.agents
      .registryEvents()
      .find((candidate) => candidate.action === "agent.disabled" && candidate.agentId === agent.id);
    expect(event?.reason).toBe("Pausing manual execution during review.");
    expect(event?.actorId).toBe(OWNER.id);

    expect(() =>
      foreman.agents.setEnabled(AGENT_ACTOR, agent.id, true, "An agent tries to re-enable itself."),
    ).toThrow(AuthorizationError);
  });
});
