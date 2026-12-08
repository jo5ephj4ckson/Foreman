import { afterEach, describe, expect, it } from "vitest";
import { AuthorizationError, ProvenanceError, ValidationError } from "@/domain/errors";
import {
  AGENT_ACTOR,
  OWNER,
  harness,
  makeIssue,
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

describe("provenance rules", () => {
  it("refuses agent-authored knowledge claiming to be human-provided", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);

    expect(() =>
      foreman.knowledge.add(AGENT_ACTOR, {
        projectId: project.id,
        kind: "known_behavior",
        title: "Inventory is authoritative on the server",
        body: "The server owns inventory state.",
        provenance: "human_provided",
      }),
    ).toThrow(ProvenanceError);
  });

  it("defaults agent knowledge to inference and keeps it visibly unverified", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const entry = foreman.knowledge.add(AGENT_ACTOR, {
      projectId: project.id,
      kind: "open_question",
      title: "Is inventory client-authoritative?",
      body: "The serializer may be writing a stale snapshot after reconnect.",
    });

    expect(entry.provenance).toBe("agent_inferred");
    expect(entry.authorType).toBe("agent");
    expect(entry.status).toBe("active");
  });

  it("requires a passing verification and a human to promote knowledge to verified", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const entry = foreman.knowledge.add(OWNER, {
      projectId: project.id,
      kind: "architecture_decision",
      title: "Inventory is server-authoritative",
      body: "The server owns inventory state; the client only renders it.",
      provenance: "human_provided",
    });

    const failed = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Inspect the save payload",
      result: "failed",
      performedByType: "human",
      notes: "The client also writes inventory state.",
    });

    expect(() => foreman.knowledge.promoteToVerified(OWNER, entry.id, failed.verification.id)).toThrow(
      /passing verification/i,
    );

    const passed = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Inspect the save payload",
      result: "passed",
      performedByType: "human",
      evidence: "Save payload contains the server copy; client copy is ignored.",
    });
    const promoted = foreman.knowledge.promoteToVerified(OWNER, entry.id, passed.verification.id);
    expect(promoted.provenance).toBe("verified");

    const event = foreman.audit
      .list({ projectId: project.id, actions: ["knowledge.verified"] })
      .at(0);
    expect(event?.after).toMatchObject({ provenance: "verified" });
  });

  it("does not allow an agent to self-promote knowledge to verified", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const entry = foreman.knowledge.add(AGENT_ACTOR, {
      projectId: project.id,
      kind: "known_behavior",
      title: "Reconnect drops items",
      body: "Observed during a simulated session.",
    });
    const issue = makeIssue(foreman, project.id);
    const verification = foreman.verifications.record(OWNER, {
      issueId: issue.id,
      kind: "manual_review",
      method: "Reconnect with a full inventory",
      result: "passed",
      performedByType: "human",
      evidence: "Items survived the reconnect in this run.",
    });

    expect(() =>
      foreman.knowledge.promoteToVerified(AGENT_ACTOR, entry.id, verification.verification.id),
    ).toThrow(AuthorizationError);
    expect(() =>
      foreman.knowledge.add(AGENT_ACTOR, {
        projectId: project.id,
        kind: "known_behavior",
        title: "Verified behavior claim",
        body: "This must not be stored as verified by an agent.",
        provenance: "verified",
        verificationId: verification.verification.id,
      }),
    ).toThrow(ProvenanceError);
  });

  it("refuses agent findings recorded as verified truth", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);

    expect(() =>
      foreman.findings.add(AGENT_ACTOR, {
        issueId: issue.id,
        title: "Root cause confirmed",
        statement: "The inventory serializer deletes items.",
        provenance: "verified",
      }),
    ).toThrow(ValidationError);
  });

  it("keeps an agent decision proposal inferred and human-gated", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const proposal = foreman.decisions.propose(AGENT_ACTOR, {
      projectId: project.id,
      issueId: issue.id,
      title: "Serialize full inventory on reconnect",
      context: "The agent recommends a fix after reading the reconnect handler.",
      decision: "Write the full inventory snapshot before the connection closes.",
    });

    expect(proposal.status).toBe("proposed");
    expect(proposal.provenance).toBe("agent_inferred");
    expect(() => foreman.decisions.accept(AGENT_ACTOR, proposal.id)).toThrow(AuthorizationError);
    expect(foreman.decisions.get(proposal.id).status).toBe("proposed");

    const accepted = foreman.decisions.accept(OWNER, proposal.id, "Owner reviewed the recommendation.");
    expect(accepted.status).toBe("accepted");
    expect(accepted.decidedByType).toBe("human");
  });

  it("materialises an accepted decision as human-provided project memory", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);
    const issue = makeIssue(foreman, project.id);
    const proposal = foreman.decisions.propose(OWNER, {
      projectId: project.id,
      issueId: issue.id,
      title: "Gate water entry on the aquatic trait",
      context: "Terrestrial and aquatic actors share the movement resolver.",
      decision: "Require the aquatic trait for water tiles.",
    });
    foreman.decisions.accept(OWNER, proposal.id);

    const entries = foreman.knowledge.list(project.id, { kinds: ["human_decision"] });
    expect(entries).toHaveLength(1);
    expect(entries[0].provenance).toBe("human_provided");
    expect(entries[0].sourceType).toBe("decision");
    expect(entries[0].sourceId).toBe(proposal.id);
  });

  it("does not let an agent record a human-provided decision", () => {
    const { foreman } = setup();
    const project = makeProject(foreman);

    expect(() =>
      foreman.decisions.propose(AGENT_ACTOR, {
        projectId: project.id,
        title: "Owner approved this",
        context: "The agent claims the owner already approved the approach.",
        decision: "Proceed with the rewrite.",
        provenance: "human_provided",
      }),
    ).toThrow(ProvenanceError);
  });
});
