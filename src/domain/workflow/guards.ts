import type {
  Authorization,
  ContradictionFlag,
  Decision,
  Finding,
  Implementation,
  Issue,
  Verification,
  AgentRun,
  AuthorizationScope,
} from "@/domain/types";

/**
 * Named, pure guards used by the workflow transition table. A guard receives an
 * immutable snapshot and answers whether the transition may proceed, plus a
 * human-readable explanation when it may not.
 *
 * Guards never mutate anything and never consult global state, which makes them
 * directly unit-testable and safe to reuse for UI "what is blocking this?" copy.
 */

export type GuardId =
  | "investigation_authorization"
  | "implementation_authorization"
  | "accepted_decision"
  | "findings_present"
  | "implementation_claimed"
  | "passing_verification"
  | "human_verification"
  | "no_blocking_flags"
  | "acceptance_ready";

export interface WorkflowSnapshot {
  issue: Issue;
  findings: Finding[];
  decisions: Decision[];
  authorizations: Authorization[];
  implementations: Implementation[];
  verifications: Verification[];
  openBlockingFlags: ContradictionFlag[];
  runs: AgentRun[];
  now: string;
}

export interface GuardCheck {
  guard: GuardId;
  ok: boolean;
  message: string;
}

function isActive(authorization: Authorization, now: string): boolean {
  if (authorization.status !== "active") return false;
  if (authorization.expiresAt && authorization.expiresAt <= now) return false;
  return true;
}

export function activeAuthorizations(
  authorizations: Authorization[],
  scopes: AuthorizationScope[],
  now: string,
): Authorization[] {
  return authorizations.filter(
    (authorization) => scopes.includes(authorization.scope) && isActive(authorization, now),
  );
}

function latestBy<T>(items: T[], date: (item: T) => string): T | undefined {
  // Snapshot rows are loaded in insertion order. On a timestamp tie, the later
  // array element is the later record; compare with >= rather than sorting so
  // same-millisecond records cannot make an older claim look like the latest.
  return items.reduce<T | undefined>(
    (latest, item) => (!latest || date(item) >= date(latest) ? item : latest),
    undefined,
  );
}

const guards: Record<GuardId, (snapshot: WorkflowSnapshot) => GuardCheck> = {
  investigation_authorization: (snapshot) => {
    const candidates = activeAuthorizations(
      snapshot.authorizations,
      ["investigation", "research"],
      snapshot.now,
    );
    const sufficient = candidates.find((authorization) =>
      authorization.permittedActions.includes("read_project_data"),
    );
    return {
      guard: "investigation_authorization",
      ok: Boolean(sufficient),
      message: sufficient
        ? "An active investigation authorization covers this work."
        : "No active investigation authorization. Grant investigation scope explicitly; it does not authorize changes.",
    };
  },

  implementation_authorization: (snapshot) => {
    const candidates = activeAuthorizations(snapshot.authorizations, ["implementation"], snapshot.now);
    const sufficient = candidates.find(
      (authorization) =>
        authorization.permittedActions.includes("modify_files") &&
        !authorization.excludedActions.includes("modify_files"),
    );
    return {
      guard: "implementation_authorization",
      ok: Boolean(sufficient),
      message: sufficient
        ? "An active implementation authorization permits changes."
        : "No active implementation authorization that permits modifying the project.",
    };
  },

  accepted_decision: (snapshot) => {
    const accepted = snapshot.decisions.find(
      (decision) => decision.status === "accepted" && decision.issueId === snapshot.issue.id,
    );
    return {
      guard: "accepted_decision",
      ok: Boolean(accepted),
      message: accepted
        ? `Accepted decision: “${accepted.title}”.`
        : "No human-accepted decision is linked to this issue. A directive, proposal or agent recommendation is not a decision.",
    };
  },

  findings_present: (snapshot) => {
    const active = snapshot.findings.filter((finding) => finding.status === "active");
    return {
      guard: "findings_present",
      ok: active.length > 0,
      message:
        active.length > 0
          ? `${active.length} finding${active.length === 1 ? "" : "s"} recorded.`
          : "No findings recorded. Record what the investigation established (including “nothing found”) before moving on.",
    };
  },

  implementation_claimed: (snapshot) => {
    const latest = latestBy(
      snapshot.implementations,
      (implementation) => implementation.createdAt,
    );
    const complete = latest?.status === "claimed" && latest.claimStatus === "claimed_complete";
    return {
      guard: "implementation_claimed",
      ok: Boolean(complete),
      message: complete
        ? "The latest implementation claim is complete. Verification is still required."
        : latest
          ? `The latest implementation claim is “${latest.claimStatus.replace(/_/g, " ")}”. Only a claimed-complete implementation can enter verification; partial or failed claims need rework or reassessment.`
          : "No implementation has been recorded. An agent's success claim must be recorded as an implementation claim first.",
    };
  },

  passing_verification: (snapshot) => {
    const latestImplementation = latestBy(
      snapshot.implementations,
      (implementation) => implementation.createdAt,
    );

    const current = snapshot.verifications.filter((verification) => {
      if (!latestImplementation) return true;
      // Strictly later: with the context's monotonic timestamps, an equal
      // timestamp cannot be distinguished from a check that ran first.
      return verification.createdAt > latestImplementation.createdAt;
    });

    if (current.length === 0) {
      return {
        guard: "passing_verification",
        ok: false,
        message: latestImplementation
          ? "No verification was recorded after the latest implementation claim. Older evidence cannot verify new work."
          : "No verification recorded.",
      };
    }

    const latestPerMethod = new Map<string, Verification>();
    for (const verification of current) {
      const key = `${verification.kind}:${verification.method.toLowerCase().trim()}`;
      const existing = latestPerMethod.get(key);
      if (!existing || verification.createdAt >= existing.createdAt) {
        latestPerMethod.set(key, verification);
      }
    }
    const failing = [...latestPerMethod.values()].filter(
      (verification) => verification.result === "failed",
    );
    if (failing.length > 0) {
      return {
        guard: "passing_verification",
        ok: false,
        message: `A verification method is failing: ${failing
          .map((verification) => `${verification.kind} “${verification.method}”`)
          .join(", ")}. Record a later passing verification for the same method or rework the change.`,
      };
    }
    const passed = current.some((verification) => verification.result === "passed");
    return {
      guard: "passing_verification",
      ok: passed,
      message: passed
        ? "A verification performed after the implementation claim passed."
        : "No verification after the implementation claim passed. Inconclusive checks are not evidence of correctness.",
    };
  },

  human_verification: (snapshot) => {
    const { issue } = snapshot;
    if (!issue.requiresHumanVerification) {
      return {
        guard: "human_verification",
        ok: true,
        message: "This issue does not require human verification.",
      };
    }
    if (issue.humanVerificationWaivedByDecisionId) {
      const waiver = snapshot.decisions.find(
        (decision) =>
          decision.id === issue.humanVerificationWaivedByDecisionId && decision.status === "accepted",
      );
      if (waiver) {
        return {
          guard: "human_verification",
          ok: true,
          message: `Human verification waived by accepted decision “${waiver.title}”.`,
        };
      }
    }
    const latestImplementation = latestBy(
      snapshot.implementations,
      (implementation) => implementation.createdAt,
    );
    const humanPass = snapshot.verifications.find(
      (verification) =>
        verification.performedByType === "human" &&
        verification.result === "passed" &&
        (!latestImplementation || verification.createdAt > latestImplementation.createdAt),
    );
    return {
      guard: "human_verification",
      ok: Boolean(humanPass),
      message: humanPass
        ? "A human verifier recorded a passing check."
        : "Human verification is required and has not been recorded. Agent claims and automated checks do not satisfy it.",
    };
  },

  no_blocking_flags: (snapshot) => {
    const blocking = snapshot.openBlockingFlags.filter((flag) => flag.status === "open");
    return {
      guard: "no_blocking_flags",
      ok: blocking.length === 0,
      message:
        blocking.length === 0
          ? "No open blocking contradiction flags."
          : `${blocking.length} open blocking flag${blocking.length === 1 ? "" : "s"}: ${blocking
              .map((flag) => flag.summary)
              .join("; ")}. A human must acknowledge or resolve them.`,
    };
  },

  acceptance_ready: (snapshot) => {
    const claimed = guards.implementation_claimed(snapshot);
    if (!claimed.ok) return { ...claimed, guard: "acceptance_ready" };
    const passing = guards.passing_verification(snapshot);
    if (!passing.ok) return { ...passing, guard: "acceptance_ready" };
    const human = guards.human_verification(snapshot);
    if (!human.ok) return { ...human, guard: "acceptance_ready" };
    const flags = guards.no_blocking_flags(snapshot);
    if (!flags.ok) return { ...flags, guard: "acceptance_ready" };
    return {
      guard: "acceptance_ready",
      ok: true,
      message: "Verification requirements are satisfied.",
    };
  },
};

export function evaluateGuards(
  guardIds: GuardId[],
  snapshot: WorkflowSnapshot,
): GuardCheck[] {
  return guardIds.map((guardId) => guards[guardId](snapshot));
}

export function allGuardsPass(checks: GuardCheck[]): boolean {
  return checks.every((check) => check.ok);
}


