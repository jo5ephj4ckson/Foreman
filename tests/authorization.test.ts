import { afterEach, describe, expect, it } from "vitest";
import { AuthorizationError, ValidationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  beginAuthorizedImplementation,
  harness,
  makeIssue,
  makeProject,
  reachAcceptedDecision,
  startInvestigation,
  tick,
  type Harness,
} from "./support/fixtures";

let active: Harness[] = [];
function setup(start = "2026-01-01T09:00:00.000Z") {
  const h = harness({ start });
  active.push(h);
  return h;
}
afterEach(() => {
  for (const h of active) h.close();
  active = [];
});

describe("authorization boundaries", () => {
  it("defaults investigation to read-only actions", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    const authorization = foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Investigate the movement resolver. Do not change anything.",
    });

    expect(authorization.permittedActions).toEqual([
      "read_project_data",
      "read_files",
      "run_readonly_commands",
    ]);
    expect(authorization.permittedActions).not.toContain("modify_files");
    expect(authorization.permittedActions).not.toContain("deploy");
    expect(authorization.permittedActions).not.toContain("use_credentials");
  });

  it("refuses to smuggle change permissions into an investigation authorization", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.authorizations.grant(OWNER, {
        projectId: project.id,
        issueId: issue.id,
        scope: "investigation",
        statement: "Investigate and just fix it quickly while you are in there.",
        permittedActions: ["read_project_data", "modify_files"],
      }),
    ).toThrow(AuthorizationError);
  });

  it("refuses implementation scope without an accepted decision on the issue", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.authorizations.grant(OWNER, {
        projectId: project.id,
        issueId: issue.id,
        scope: "implementation",
        statement: "Implement the fix that everyone knows is needed.",
      }),
    ).toThrow(/accepted decision/i);
  });

  it("refuses implementation scope whose actions cannot actually permit changes", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);

    expect(() =>
      foreman.authorizations.grant(OWNER, {
        projectId: project.id,
        issueId: issue.id,
        scope: "implementation",
        statement: "Permission to read the code and think about the change.",
        decisionId: decision.id,
        permittedActions: ["read_project_data"],
      }),
    ).toThrow(/modify_files/i);
  });

  it("refuses changes to authorization by non-human actors", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const authorization = foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Investigate the behavior only, no project changes.",
    });

    expect(() =>
      foreman.authorizations.grant(AGENT_ACTOR, {
        projectId: project.id,
        issueId: issue.id,
        scope: "implementation",
        statement: "Grant myself permission to implement whatever I decide.",
      }),
    ).toThrow(AuthorizationError);

    expect(() => foreman.authorizations.revoke(AGENT_ACTOR, authorization.id, "I changed my mind.")).toThrow(
      AuthorizationError,
    );
    expect(foreman.authorizations.get(authorization.id).status).toBe("active");
  });

  it("treats an expired authorization as inactive everywhere", () => {
    const h = setup("2026-01-01T09:00:00.000Z");
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Investigate the resolver before the weekend freeze.",
      expiresAt: "2026-01-02T00:00:00.000Z",
    });

    tick(h, 2 * 24 * 60 * 60 * 1000);

    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "start_investigation" }),
    ).toThrow(/investigation authorization/i);
    expect(foreman.issues.get(issue.id).state).toBe("NEEDS_INVESTIGATION");
  });

  it("blocks dispatching a prepared run after the grant is revoked", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const authorization = startInvestigation(foreman, issue.id);
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { run } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "investigation",
    });
    expect(run.authorizationId).toBe(authorization.id);

    foreman.authorizations.revoke(OWNER, authorization.id, "Owner paused all investigation work.");
    expect(() => foreman.runs.dispatch(OWNER, run.id)).toThrow(/revoked/i);
  });

  it("refuses an implementation run whose required actions were not granted", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    // Grant only editing permission; the transition guard accepts it, but a run
    // that needs to read the project must not be prepared.
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "implementation",
      statement: "Permit editing the movement resolver only.",
      decisionId: decision.id,
      permittedActions: ["modify_files"],
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "authorize_implementation" });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "begin_implementation" });

    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    expect(() =>
      foreman.runs.prepare(OWNER, {
        issueId: issue.id,
        agentId: agent.id,
        runKind: "implementation",
      }),
    ).toThrow(/read_project_data|read_files/i);
  });

  it("refuses a run kind that the authorization scope cannot cover", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const decision = reachAcceptedDecision(foreman, issue.id);
    beginAuthorizedImplementation(foreman, issue.id, decision.id);
    const aResult = foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Implemented the aquatic gate",
      claimStatus: "claimed_complete",
    });
    void aResult;
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" });

    const investigationOnly = foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Read-only permission to inspect the current verification state.",
    });
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;

    expect(() =>
      foreman.runs.prepare(OWNER, {
        issueId: issue.id,
        agentId: agent.id,
        runKind: "verification",
        authorizationId: investigationOnly.id,
      }),
    ).toThrow(/cannot cover a verification run/i);
  });

  it("records reported actions outside the grant as a blocking contradiction", () => {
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
      claimSummary: "Changed the resolver and deployed it to the staging server.",
      reportedActions: ["read_project_data", "read_files", "modify_files", "deploy"],
      reportedChanges: ["src/movement/resolver.ts"],
    });

    const flags = foreman.contradictions.list({ issueId: issue.id, statuses: ["open"] });
    const scopeFlag = flags.find((flag) => flag.kind === "scope_exceeded");
    expect(scopeFlag).toBeDefined();
    expect(scopeFlag?.severity).toBe("blocking");
    expect(scopeFlag?.summary).toContain("deploy");

    foreman.implementations.record(OWNER, {
      issueId: issue.id,
      summary: "Aquatic gate added",
      claimStatus: "claimed_complete",
    });
    expect(() =>
      foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "claim_complete" }),
    ).toThrow(/blocking/i);
  });

  it("does not count an authorization from another issue", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const first = makeIssue(foreman, project.id, { title: "First issue about monsters" });
    const second = makeIssue(foreman, project.id, { title: "Second issue about boats" });
    const firstAuth = startInvestigation(foreman, first.id);
    foreman.issues.transition(OWNER, { issueId: second.id, transitionId: "triage" });

    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    expect(() =>
      foreman.runs.prepare(OWNER, {
        issueId: second.id,
        agentId: agent.id,
        runKind: "investigation",
        authorizationId: firstAuth.id,
      }),
    ).toThrow(ValidationError);
  });
});
