import { createForeman, type Foreman } from "@/services";
import type {
  Actor,
  Authorization,
  Decision,
  Issue,
  Project,
} from "@/domain/types";

/** A human operator. There is no authentication in the MVP; authority is by actor type. */
export const OWNER: Actor = { type: "human", id: "owner", label: "Project Owner" };
export const SECOND_HUMAN: Actor = { type: "human", id: "owner-2", label: "Second Human" };
export const AGENT_ACTOR: Actor = { type: "agent", id: "external-agent", label: "External Agent" };

export interface Harness {
  foreman: Foreman;
  close(): void;
  clock: {
    set(iso: string): void;
    advanceMs(ms: number): void;
  };
}

export function harness(options: { start?: string } = {}): Harness {
  let current = new Date(options.start ?? "2026-01-01T09:00:00.000Z");
  const foreman = createForeman({
    databasePath: ":memory:",
    clock: () => current,
  });
  return {
    foreman,
    close: () => foreman.close(),
    clock: {
      set: (iso) => {
        current = new Date(iso);
      },
      advanceMs: (ms) => {
        current = new Date(current.getTime() + ms);
      },
    },
  };
}

export function tick(harness: Harness, ms = 1000): void {
  harness.clock.advanceMs(ms);
}

export const DEFAULT_MISSION =
  "Tidefall is a cooperative sailing game where the world must feel physically consistent.";

export function makeProject(foreman: Foreman, overrides: Partial<{ name: string; mission: string }> = {}): Project {
  return foreman.projects.create(OWNER, {
    name: overrides.name ?? "Tidefall",
    mission: overrides.mission ?? DEFAULT_MISSION,
    description: "Fixture project for tests.",
    projectType: "software",
  });
}

export function makeConstraint(
  foreman: Foreman,
  projectId: string,
  statement = "Ordinary terrestrial monsters must never traverse water.",
) {
  return foreman.projects.addConstraint(OWNER, {
    projectId,
    statement,
    category: "non_negotiable",
  });
}

export function makeIssue(
  foreman: Foreman,
  projectId: string,
  overrides: Partial<{ title: string; problemStatement: string }> = {},
): Issue {
  return foreman.issues.create(OWNER, {
    projectId,
    title: overrides.title ?? "Monsters walking on water",
    problemStatement:
      overrides.problemStatement ?? "Terrestrial monsters appear able to traverse water.",
    expectedBehavior: "Ordinary terrestrial monsters should not traverse water.",
    requiredInvestigation: "Determine where movement and traversal permissions are enforced.",
    severity: "high",
  });
}

/** Triages, grants investigation scope and moves to INVESTIGATING. */
export function startInvestigation(
  foreman: Foreman,
  issueId: string,
): Authorization {
  const issue = foreman.issues.get(issueId);
  foreman.issues.transition(OWNER, { issueId, transitionId: "triage" });
  const authorization = foreman.authorizations.grant(OWNER, {
    projectId: issue.projectId,
    issueId,
    scope: "investigation",
    statement: "Investigate where traversal permissions are enforced. Read-only, no changes.",
  });
  foreman.issues.transition(OWNER, { issueId, transitionId: "start_investigation" });
  return authorization;
}

export function addRootCauseFinding(foreman: Foreman, issueId: string) {
  return foreman.findings.add(OWNER, {
    issueId,
    title: "Water traversal is allowed by the generic movement resolver",
    statement:
      "The movement resolver only checks terrain cost and never consults the aquatic trait, so terrestrial monsters enter water tiles.",
    kind: "root_cause",
    provenance: "observed",
    evidence: "Read src/movement/resolver.ts lines 40-88 during investigation.",
  });
}

/**
 * Drives the happy path up to AWAITING_DECISION with findings and an accepted
 * decision. Returns the accepted decision.
 */
export function reachAcceptedDecision(foreman: Foreman, issueId: string): Decision {
  startInvestigation(foreman, issueId);
  addRootCauseFinding(foreman, issueId);
  foreman.issues.transition(OWNER, { issueId, transitionId: "findings_ready" });
  foreman.issues.transition(OWNER, { issueId, transitionId: "send_for_decision" });
  const decision = foreman.decisions.propose(OWNER, {
    projectId: foreman.issues.get(issueId).projectId,
    issueId,
    title: "Gate water entry on the aquatic trait",
    context: "Terrestrial monsters share the generic movement resolver with aquatic actors.",
    decision: "Require an aquatic trait for water traversal and keep the terrain cost rule unchanged.",
    rationale: "Smallest change that restores the intended behavior and preserves aquatic actors.",
  });
  return foreman.decisions.accept(OWNER, decision.id, "Approved for a scoped fix.");
}

/** Grants implementation scope and moves the issue to IMPLEMENTING. */
export function beginAuthorizedImplementation(
  foreman: Foreman,
  issueId: string,
  decisionId: string,
): Authorization {
  const issue = foreman.issues.get(issueId);
  const authorization = foreman.authorizations.grant(OWNER, {
    projectId: issue.projectId,
    issueId,
    scope: "implementation",
    statement: "Implement the approved aquatic-trait gate in the movement resolver only.",
    decisionId,
  });
  foreman.issues.transition(OWNER, { issueId, transitionId: "authorize_implementation" });
  foreman.issues.transition(OWNER, { issueId, transitionId: "begin_implementation" });
  return authorization;
}

/** Records an implementation claim and moves to AWAITING_VERIFICATION. */
export function claimImplementation(foreman: Foreman, issueId: string) {
  const implementation = foreman.implementations.record(OWNER, {
    issueId,
    summary: "Gate water traversal on the aquatic trait",
    details: "Added an aquatic check before terrain cost evaluation.",
    changedScope: ["src/movement/resolver.ts"],
    claimStatus: "claimed_complete",
    evidence: "Change applied locally; tests not yet run by the implementer.",
  });
  foreman.issues.transition(OWNER, { issueId, transitionId: "claim_complete" });
  return implementation;
}

/** Full happy path through verification and human acceptance. */
export function completeAndAccept(foreman: Foreman, issueId: string) {
  const decision = reachAcceptedDecision(foreman, issueId);
  beginAuthorizedImplementation(foreman, issueId, decision.id);
  claimImplementation(foreman, issueId);
  const verification = foreman.verifications.record(OWNER, {
    issueId,
    kind: "manual_review",
    method: "Replay the reported scenario",
    result: "passed",
    performedByType: "human",
    evidence: "Loaded the save, walked a terrestrial monster into water: it stopped at the shoreline.",
  });
  foreman.issues.transition(OWNER, { issueId, transitionId: "mark_verified" });
  foreman.issues.transition(OWNER, { issueId, transitionId: "accept" });
  return { decision, verification };
}
