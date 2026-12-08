import type { IssueState } from "@/domain/types";

/**
 * Presentation metadata for workflow states. Kept separate from the transition
 * rules so labels can change without touching domain logic.
 */
export const STATE_LABELS: Record<IssueState, string> = {
  CAPTURED: "Captured",
  NEEDS_INVESTIGATION: "Needs investigation",
  INVESTIGATING: "Investigating",
  FINDINGS_READY: "Findings ready",
  AWAITING_DECISION: "Awaiting decision",
  AUTHORIZED: "Authorized",
  IMPLEMENTING: "Implementing",
  AWAITING_VERIFICATION: "Awaiting verification",
  VERIFIED: "Verified",
  ACCEPTED: "Accepted",
  BLOCKED: "Blocked",
  FAILED: "Failed",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  REOPENED: "Reopened",
};

export type StateGroup =
  | "intake"
  | "investigation"
  | "decision"
  | "implementation"
  | "verification"
  | "closed"
  | "exception";

export const STATE_GROUPS: Record<IssueState, StateGroup> = {
  CAPTURED: "intake",
  NEEDS_INVESTIGATION: "investigation",
  INVESTIGATING: "investigation",
  FINDINGS_READY: "investigation",
  AWAITING_DECISION: "decision",
  AUTHORIZED: "decision",
  IMPLEMENTING: "implementation",
  AWAITING_VERIFICATION: "verification",
  VERIFIED: "verification",
  ACCEPTED: "closed",
  BLOCKED: "exception",
  FAILED: "exception",
  REJECTED: "exception",
  CANCELLED: "closed",
  REOPENED: "exception",
};

/** The nominal happy path, used for progress rendering only. */
export const HAPPY_PATH: IssueState[] = [
  "CAPTURED",
  "NEEDS_INVESTIGATION",
  "INVESTIGATING",
  "FINDINGS_READY",
  "AWAITING_DECISION",
  "AUTHORIZED",
  "IMPLEMENTING",
  "AWAITING_VERIFICATION",
  "VERIFIED",
  "ACCEPTED",
];

/** States in which the human is expected to act before the project can move. */
export const HUMAN_ATTENTION_STATES: IssueState[] = [
  "CAPTURED",
  "FINDINGS_READY",
  "AWAITING_DECISION",
  "AWAITING_VERIFICATION",
  "VERIFIED",
  "BLOCKED",
  "FAILED",
  "REOPENED",
];

export function isActiveState(state: IssueState): boolean {
  return state !== "ACCEPTED" && state !== "CANCELLED";
}

/** Human-readable requirement summary for a state. */
export const STATE_MEANING: Record<IssueState, string> = {
  CAPTURED: "Raw observation captured; needs triage by the owner.",
  NEEDS_INVESTIGATION: "Structured issue waiting for an authorized investigation.",
  INVESTIGATING: "An authorized agent is investigating. Implementation is not authorized.",
  FINDINGS_READY: "Investigation produced findings; the owner must review them.",
  AWAITING_DECISION: "A decision on the approach is required before any implementation.",
  AUTHORIZED: "A human decision and an implementation authorization exist.",
  IMPLEMENTING: "Authorized implementation in progress.",
  AWAITING_VERIFICATION: "Implementation was claimed complete. Claims are not verified work.",
  VERIFIED: "Verification passed; still requires human acceptance.",
  ACCEPTED: "Human accepted the work. Reopen if evidence later contradicts it.",
  BLOCKED: "Progress is blocked; a human must remove the blocker.",
  FAILED: "The attempt failed or was reported failed. A human must decide the next move.",
  REJECTED: "The proposal was rejected by the owner.",
  CANCELLED: "The issue was cancelled. Terminal.",
  REOPENED: "Reopened after completion or rejection; needs triage or re-authorization.",
};
