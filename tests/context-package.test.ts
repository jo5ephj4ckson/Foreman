import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_ACTOR,
  OWNER,
  harness,
  makeConstraint,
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

const RAW = "Monsters are walking on water.\nBoats should still float, obviously.";

function preparePackage(h: Harness) {
  const { foreman } = h;
  const project = makeProject(foreman, { name: "Tidefall" });
  makeConstraint(foreman, project.id);

  foreman.knowledge.add(OWNER, {
    projectId: project.id,
    kind: "reference",
    title: "Movement resolver",
    body: "REFERENCE-BODY: terrain traversal is resolved in src/movement/resolver.ts.",
    provenance: "human_provided",
  });
  foreman.knowledge.add(AGENT_ACTOR, {
    projectId: project.id,
    kind: "open_question",
    title: "Possible stale cache",
    body: "HYPOTHESIS-BODY: the water traversal cache may not be invalidated.",
  });

  const superseded = foreman.knowledge.add(OWNER, {
    projectId: project.id,
    kind: "known_behavior",
    title: "Old traversal rule",
    body: "SUPERSEDED-BODY: water was previously impassable for every actor.",
    provenance: "human_provided",
  });
  foreman.knowledge.supersede(OWNER, superseded.id, {
    title: "Current traversal rule",
    body: "Aquatic actors may enter water; terrestrial actors may not.",
    provenance: "human_provided",
  });

  foreman.knowledge.add(OWNER, {
    projectId: project.id,
    kind: "architecture_decision",
    title: "Traversal authority",
    body: "ARCHITECTURE-BODY: the movement layer owns traversal; rendering only reflects it.",
    provenance: "human_provided",
  });

  const rejected = foreman.decisions.propose(OWNER, {
    projectId: project.id,
    title: "Renderer-only water fix",
    context: "A proposed shortcut that avoids touching movement behavior.",
    decision: "Hide terrestrial monsters whenever they overlap a water tile.",
  });
  foreman.decisions.reject(
    OWNER,
    rejected.id,
    "This hides the symptom and does not enforce traversal.",
  );

  foreman.failures.record(OWNER, {
    projectId: project.id,
    title: "Global water cache",
    approach: "Cache water tile passability in a global mutable map.",
    whyFailed: "FAILURE-BODY: the cache was never invalidated and leaked between saves.",
    evidence: "Observed after two reconnects.",
  });

  const observation = foreman.observations.capture(OWNER, {
    projectId: project.id,
    rawText: RAW,
  });
  const { issue } = foreman.observations.convertToIssue(OWNER, {
    observationId: observation.id,
    title: "Monsters walking on water",
    problemStatement: "Terrestrial monsters appear able to traverse water.",
    expectedBehavior: "Ordinary terrestrial monsters should not traverse water.",
    requiredInvestigation: "Determine where movement/traversal permissions are enforced.",
  });
  startInvestigation(foreman, issue.id);
  const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
  const { run, taskPackage } = foreman.runs.prepare(OWNER, {
    issueId: issue.id,
    agentId: agent.id,
    runKind: "investigation",
  });
  return { project, issue, run, taskPackage };
}

describe("context packages", () => {
  it("assembles mission, constraints, decisions, references, findings, failures and scope", () => {
    const h = setup();
    const { foreman } = h;
    const { taskPackage, project } = preparePackage(h);

    expect(taskPackage.renderedText).toContain(project.mission);
    expect(taskPackage.renderedText).toContain("Ordinary terrestrial monsters must never traverse water.");
    expect(taskPackage.renderedText).toContain("REFERENCE-BODY");
    expect(taskPackage.renderedText).toContain("FAILURE-BODY");
    expect(taskPackage.renderedText).toContain("ARCHITECTURE-BODY");
    expect(taskPackage.renderedText).toContain("Renderer-only water fix");
    expect(taskPackage.renderedText).toContain("does not enforce traversal");
    expect(taskPackage.renderedText).toContain("Rejected decisions");
    expect(taskPackage.renderedText).toContain("Read-only, no changes");
    expect(taskPackage.renderedText).toContain(RAW);
    expect(taskPackage.tokenEstimate).toBeGreaterThan(0);
    expect(taskPackage.itemCount).toBe(
      taskPackage.sections.reduce((count, section) => count + section.items.length, 0),
    );
    expect(taskPackage.instructions).toContain("Authorization boundary (hard limits)");
  });

  it("excludes superseded knowledge and labels inferences as hypotheses", () => {
    const h = setup();
    const { taskPackage } = preparePackage(h);

    expect(taskPackage.renderedText).not.toContain("SUPERSEDED-BODY");
    expect(taskPackage.renderedText).toContain("Current traversal rule");
    expect(taskPackage.renderedText).toContain("HYPOTHESIS-BODY");
    expect(taskPackage.renderedText).toContain("Working hypotheses — unverified, not project facts");
    expect(taskPackage.renderedText).toContain("[Agent inferred]");
    expect(taskPackage.excluded.join(" ")).toMatch(/superseded/i);
    expect(taskPackage.excluded.join(" ")).toMatch(/credential/i);
    expect(taskPackage.excluded.join(" ")).toMatch(/does not scan/i);
  });

  it("records provenance on every context item", () => {
    const h = setup();
    const { taskPackage } = preparePackage(h);
    const items = taskPackage.sections.flatMap((section) => section.items);
    expect(items.length).toBeGreaterThan(5);
    for (const item of items) {
      expect(typeof item.sourceType).toBe("string");
      expect(typeof item.sourceId).toBe("string");
      expect(item.text.length).toBeGreaterThan(0);
    }
    const inference = items.find((item) => item.text.includes("HYPOTHESIS-BODY"));
    expect(inference?.provenance).toBe("agent_inferred");
    const constraint = items.find((item) => item.text.includes("terrestrial monsters must never"));
    expect(constraint?.provenance).toBe("human_provided");
  });

  it("keeps the package as an immutable snapshot of what the agent received", () => {
    const h = setup();
    const { foreman } = h;
    const { taskPackage, run, project } = preparePackage(h);
    const originalText = taskPackage.renderedText;

    foreman.projects.updateMission(OWNER, project.id, "The mission changed after delegation.");
    const reread = foreman.runs.getPackage(taskPackage.id);
    expect(reread.renderedText).toBe(originalText);
    expect(reread.instructions).toBe(taskPackage.instructions);
    expect(foreman.runs.get(run.id).instructions).toBe(taskPackage.instructions);
    expect(reread.renderedText).not.toContain("The mission changed after delegation.");
  });

  it("includes the structured issue and marks unknown expected behavior instead of inventing it", () => {
    const h = setup();
    const { foreman } = h;
    const project = makeProject(foreman);
    const issue = foreman.issues.create(OWNER, {
      projectId: project.id,
      title: "Inventory loses items",
      problemStatement: "Do not invent an expected behavior here.",
      requiresHumanVerification: true,
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "triage" });
    foreman.authorizations.grant(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      scope: "investigation",
      statement: "Investigate the inventory loss read-only; no changes.",
    });
    foreman.issues.transition(OWNER, { issueId: issue.id, transitionId: "start_investigation" });
    const agent = foreman.agents.list().find((candidate) => candidate.providerKey === "manual")!;
    const { taskPackage } = foreman.runs.prepare(OWNER, {
      issueId: issue.id,
      agentId: agent.id,
      runKind: "investigation",
    });

    expect(taskPackage.renderedText).toContain("Do not invent an expected behavior here.");
    expect(taskPackage.renderedText).toContain("Do not invent expected behavior");
  });
});
