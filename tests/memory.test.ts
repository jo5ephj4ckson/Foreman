import { afterEach, describe, expect, it } from "vitest";
import { AuthorizationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  addRootCauseFinding,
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

describe("project memory", () => {
  it("materialises structured work as memory entries with sources", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    startInvestigation(foreman, issue.id);
    addRootCauseFinding(foreman, issue.id);
    foreman.failures.record(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      title: "Cache the water check",
      approach: "Memoize the aquatic check per tile.",
      whyFailed: "Tile edits invalidated the cache incorrectly.",
    });
    foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "automated_test",
      method: "movement.test.ts",
      result: "passed",
      performedByType: "tool",
      evidence: "14 passed",
    });

    const entries = foreman.knowledge.list(project.id, { statuses: ["active"] });
    const kinds = entries.map((entry) => entry.kind);
    expect(kinds).toContain("investigation_finding");
    expect(kinds).toContain("failed_approach");
    expect(kinds).toContain("verification_result");

    const findingEntry = entries.find((entry) => entry.kind === "investigation_finding")!;
    expect(findingEntry.sourceType).toBe("finding");
    expect(findingEntry.sourceId).toBeTruthy();
    expect(findingEntry.provenance).toBe("observed");

    const failedEntry = entries.find((entry) => entry.kind === "failed_approach")!;
    expect(failedEntry.body).toContain("Why it failed");
    expect(failedEntry.sourceType).toBe("failed_approach");

    const verificationEntry = entries.find((entry) => entry.kind === "verification_result")!;
    expect(verificationEntry.provenance).toBe("observed");
    expect(verificationEntry.body).toContain("14 passed");
  });

  it("supersedes rather than edits memory and retires entries deliberately", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const original = foreman.knowledge.add(OWNER, {
      projectId: project.id,
      kind: "architecture_decision",
      title: "Inventory is server-authoritative",
      body: "The server owns inventory state.",
      provenance: "human_provided",
    });
    const replacement = foreman.knowledge.supersede(OWNER, original.id, {
      title: "Inventory is server-authoritative with a client cache",
      body: "The server owns state; the client keeps a reconciling cache.",
      provenance: "human_provided",
    });

    const old = foreman.knowledge.get(original.id);
    expect(old.status).toBe("superseded");
    expect(old.supersededById).toBe(replacement.id);
    expect(replacement.supersedesId).toBe(original.id);
    expect(foreman.knowledge.list(project.id, { statuses: ["active"] }).map((entry) => entry.id)).toEqual([
      replacement.id,
    ]);

    const retracted = foreman.knowledge.retract(OWNER, replacement.id, "Outdated after the sync rewrite.");
    expect(retracted.status).toBe("retracted");
    expect(() => foreman.knowledge.retract(AGENT_ACTOR, replacement.id, "agents cannot do this")).toThrow(
      AuthorizationError,
    );

    const history = foreman.knowledge.list(project.id, { statuses: ["superseded", "retracted"] });
    expect(history.map((entry) => entry.id).sort()).toEqual([original.id, replacement.id].sort());
  });

  it("supports search and kind filters without leaking other projects", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const other = makeProject(foreman, { name: "Harborlight" });
    foreman.knowledge.add(OWNER, {
      projectId: project.id,
      kind: "known_behavior",
      title: "Boats traverse water",
      body: "Boats, battleships, mermaids, sharks and squids may traverse water.",
      provenance: "human_provided",
    });
    foreman.knowledge.add(OWNER, {
      projectId: other.id,
      kind: "known_behavior",
      title: "Unrelated behavior",
      body: "This belongs to another project.",
      provenance: "human_provided",
    });

    const found = foreman.knowledge.list(project.id, { search: "mermaids" });
    expect(found).toHaveLength(1);
    expect(found[0].title).toBe("Boats traverse water");

    const references = foreman.knowledge.list(project.id, { kinds: ["reference"] });
    expect(references).toHaveLength(0);
  });

  it("records human-only tasks for things agents cannot do", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const task = foreman.humanTasks.create(OWNER, {
      projectId: project.id,
      title: "Provide the reproduction save file",
      detail: "The agent cannot access the owner's local save directory.",
    });
    expect(task.status).toBe("open");
    const done = foreman.humanTasks.complete(OWNER, task.id);
    expect(done.status).toBe("done");
    expect(done.completedAt).toBeTruthy();
  });
});
