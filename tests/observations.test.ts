import { afterEach, describe, expect, it } from "vitest";
import { AuthorizationError, ConflictError, ValidationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  harness,
  makeProject,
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

const RAW =
  "  The inventory window sometimes loses items\nafter reconnecting.\n(it shows 12 slots, then 9)  ";

describe("natural-language capture and interpretation", () => {
  it("preserves the original human wording exactly", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, {
      projectId: project.id,
      rawText: RAW,
    });

    const stored = foreman.observations.get(observation.id);
    expect(stored.rawText).toBe(RAW);
    expect(stored.capturedByType).toBe("human");
    expect(stored.status).toBe("captured");

    const event = foreman.audit
      .list({ projectId: project.id, actions: ["observation.captured"] })
      .at(0);
    expect(event?.after).toMatchObject({ rawTextLength: RAW.length });
    // The audit event must not become a second, editable copy of the wording.
    expect(JSON.stringify(event)).not.toContain(RAW);
  });

  it("rejects attempts to rewrite the original wording at the database level", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, {
      projectId: project.id,
      rawText: RAW,
    });

    expect(() =>
      foreman.db
        .prepare("UPDATE observations SET raw_text = ? WHERE id = ?")
        .run("a cleaned-up summary", observation.id),
    ).toThrow(/immutable/i);
    expect(foreman.observations.get(observation.id).rawText).toBe(RAW);
  });

  it("stores an agent interpretation separately from the raw wording", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });

    const interpretation = foreman.observations.interpret(AGENT_ACTOR, {
      observationId: observation.id,
      summary: "Inventory items disappear after a reconnect.",
      observedBehavior: "Item slots decrease after reconnecting.",
      expectedBehavior: "Inventory contents persist across reconnects.",
      knownExceptions: "Unknown until supplied or investigated.",
      requiredInvestigation: "Find where inventory state is serialized and restored.",
      assumptions: ["The issue is client-side rather than server-side."],
      model: "manual-structuring-v1",
    });

    expect(interpretation.provenance).toBe("agent_inferred");
    expect(interpretation.authorType).toBe("agent");
    expect(interpretation.status).toBe("proposed");
    expect(interpretation.isCurrent).toBe(true);
    expect(interpretation.assumptions).toHaveLength(1);

    const stored = foreman.observations.get(observation.id);
    expect(stored.rawText).toBe(RAW);
    expect(stored.status).toBe("captured");
  });

  it("refuses agent interpretations that claim more than inference", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });

    expect(() =>
      foreman.observations.interpret(AGENT_ACTOR, {
        observationId: observation.id,
        summary: "Inventory loss is caused by the serializer.",
        provenance: "agent_discovered",
      }),
    ).toThrow(ValidationError);
  });

  it("does not let an unconfirmed interpretation become the issue statement", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });
    foreman.observations.interpret(AGENT_ACTOR, {
      observationId: observation.id,
      summary: "Inventory items disappear after a reconnect.",
      expectedBehavior: "Items persist.",
    });

    expect(() =>
      foreman.observations.convertToIssue(OWNER, {
        observationId: observation.id,
        title: "Inventory loses items after reconnect",
      }),
    ).toThrow(/not been confirmed/i);
  });

  it("converts only after human confirmation, keeping the link to the original wording", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });
    const interpretation = foreman.observations.interpret(AGENT_ACTOR, {
      observationId: observation.id,
      summary: "Inventory items disappear after a reconnect.",
      observedBehavior: "9 of 12 slots remain after reconnecting.",
      expectedBehavior: "All items persist.",
      requiredInvestigation: "Find the inventory serialization path.",
    });
    foreman.observations.confirmInterpretation(OWNER, interpretation.id);

    const { issue, observation: updated } = foreman.observations.convertToIssue(OWNER, {
      observationId: observation.id,
      title: "Inventory loses items after reconnect",
    });

    expect(issue.state).toBe("CAPTURED");
    expect(issue.problemStatement).toBe("Inventory items disappear after a reconnect.");
    expect(issue.expectedBehavior).toBe("All items persist.");
    expect(issue.observationId).toBe(observation.id);
    expect(updated.status).toBe("linked");
    expect(updated.issueId).toBe(issue.id);
    expect(updated.rawText).toBe(RAW);

    expect(() =>
      foreman.observations.convertToIssue(OWNER, {
        observationId: observation.id,
        title: "Duplicate conversion attempt",
      }),
    ).toThrow(ConflictError);
  });

  it("accepts a human-authored structured statement without an interpretation", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });

    const { issue, interpretation } = foreman.observations.convertToIssue(OWNER, {
      observationId: observation.id,
      title: "Inventory loses items after reconnect",
      problemStatement: "After reconnecting, the inventory drops items that were present before.",
      expectedBehavior: "Inventory contents survive reconnects.",
      knownExceptions: "Not yet known.",
    });

    expect(issue.problemStatement).toMatch(/drops items/);
    expect(issue.knownExceptions).toBe("Not yet known.");
    expect(interpretation).toBeNull();
    expect(foreman.observations.get(observation.id).rawText).toBe(RAW);
  });

  it("preserves corrections as new interpretations that supersede the old one", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });
    const first = foreman.observations.interpret(AGENT_ACTOR, {
      observationId: observation.id,
      summary: "Inventory items disappear after reconnecting.",
    });
    foreman.observations.confirmInterpretation(OWNER, first.id);

    const corrected = foreman.observations.interpret(OWNER, {
      observationId: observation.id,
      summary:
        "After reconnecting, the inventory shows fewer slots than before; items are not gone, the slots are hidden.",
      provenance: "human_provided",
    });

    expect(corrected.status).toBe("proposed");
    expect(corrected.supersedesId).toBe(first.id);
    const history = foreman.observations.interpretations(observation.id);
    expect(history).toHaveLength(2);
    const old = history.find((entry) => entry.id === first.id)!;
    expect(old.status).toBe("superseded");
    expect(old.isCurrent).toBe(false);
    expect(foreman.observations.get(observation.id).rawText).toBe(RAW);
    expect(foreman.observations.currentInterpretation(observation.id)?.id).toBe(corrected.id);
  });

  it("refuses an agent replacing a human-confirmed interpretation", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const observation = foreman.observations.capture(OWNER, { projectId: project.id, rawText: RAW });
    const humanReading = foreman.observations.interpret(OWNER, {
      observationId: observation.id,
      summary: "Slots are hidden after reconnect, not items deleted.",
      provenance: "human_provided",
    });
    foreman.observations.confirmInterpretation(OWNER, humanReading.id);

    expect(() =>
      foreman.observations.interpret(AGENT_ACTOR, {
        observationId: observation.id,
        summary: "The server deletes items on disconnect.",
      }),
    ).toThrow(AuthorizationError);

    expect(foreman.observations.currentInterpretation(observation.id)?.id).toBe(humanReading.id);
  });
});
