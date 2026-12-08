import type { ActorType, Issue, IssueState } from "@/domain/types";
import type { GuardId } from "@/domain/workflow/guards";

/**
 * The explicit, declarative workflow. Adding a state or a transition is a data
 * change here plus a guard if needed; services and UI read this table rather
 * than hard-coding lifecycle logic.
 */

export interface TransitionDefinition {
  id: string;
  from: IssueState[];
  /** `null` means "return to the state the issue was blocked from". */
  to: IssueState | null;
  label: string;
  guidance: string;
  actorTypes: ActorType[];
  requiresReason: boolean;
  guards: GuardId[];
  tone: "advance" | "decision" | "exception" | "close";
}

const ALL_ACTIVE: IssueState[] = [
  "CAPTURED",
  "NEEDS_INVESTIGATION",
  "INVESTIGATING",
  "FINDINGS_READY",
  "AWAITING_DECISION",
  "AUTHORIZED",
  "IMPLEMENTING",
  "AWAITING_VERIFICATION",
  "VERIFIED",
  "REOPENED",
  "BLOCKED",
  "FAILED",
  "REJECTED",
];

const BLOCKABLE: IssueState[] = ALL_ACTIVE.filter((state) => state !== "BLOCKED");

const CANCELLABLE: IssueState[] = ALL_ACTIVE.filter((state) => state !== "REJECTED");

export const TRANSITIONS: TransitionDefinition[] = [
  {
    id: "triage",
    from: ["CAPTURED"],
    to: "NEEDS_INVESTIGATION",
    label: "Triage: needs investigation",
    guidance: "Accept the capture as a structured issue that needs authorized investigation.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: [],
    tone: "advance",
  },
  {
    id: "skip_investigation",
    from: ["NEEDS_INVESTIGATION"],
    to: "AWAITING_DECISION",
    label: "Skip investigation (decision already exists)",
    guidance:
      "Use only when the owner already has enough evidence. Requires an accepted decision linked to this issue.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: ["accepted_decision"],
    tone: "decision",
  },
  {
    id: "start_investigation",
    from: ["NEEDS_INVESTIGATION", "FINDINGS_READY"],
    to: "INVESTIGATING",
    label: "Start investigation",
    guidance: "Requires an active investigation authorization. That does not authorize changes.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["investigation_authorization"],
    tone: "advance",
  },
  {
    id: "findings_ready",
    from: ["INVESTIGATING"],
    to: "FINDINGS_READY",
    label: "Findings ready",
    guidance: "Record at least one finding first. Findings carry their own provenance.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["findings_present"],
    tone: "advance",
  },
  {
    id: "send_for_decision",
    from: ["FINDINGS_READY"],
    to: "AWAITING_DECISION",
    label: "Send for decision",
    guidance: "Hand the findings to the owner for an explicit decision before any implementation.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: [],
    tone: "decision",
  },
  {
    id: "authorize_implementation",
    from: ["AWAITING_DECISION"],
    to: "AUTHORIZED",
    label: "Authorize implementation",
    guidance: "Requires an accepted human decision and an active implementation authorization.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["accepted_decision", "implementation_authorization"],
    tone: "decision",
  },
  {
    id: "begin_implementation",
    from: ["AUTHORIZED"],
    to: "IMPLEMENTING",
    label: "Begin implementation",
    guidance: "Confirm the scope, then move into active implementation.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["implementation_authorization", "no_blocking_flags"],
    tone: "advance",
  },
  {
    id: "revise_decision",
    from: ["AUTHORIZED"],
    to: "AWAITING_DECISION",
    label: "Return to decision",
    guidance: "Use when the approach must be reconsidered before implementation starts.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "decision",
  },
  {
    id: "claim_complete",
    from: ["IMPLEMENTING"],
    to: "AWAITING_VERIFICATION",
    label: "Move to verification",
    guidance:
      "Requires a recorded implementation claim. This records “claimed complete”, never “verified”.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["implementation_claimed", "no_blocking_flags"],
    tone: "advance",
  },
  {
    id: "mark_verified",
    from: ["AWAITING_VERIFICATION"],
    to: "VERIFIED",
    label: "Mark verified",
    guidance:
      "Requires passing verification recorded after the implementation claim, plus human verification when required.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: [
      "implementation_claimed",
      "passing_verification",
      "human_verification",
      "no_blocking_flags",
    ],
    tone: "advance",
  },
  {
    id: "rework_after_verification",
    from: ["AWAITING_VERIFICATION"],
    to: "IMPLEMENTING",
    label: "Return to implementation",
    guidance: "Use when verification failed or found the change insufficient.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: ["implementation_authorization"],
    tone: "exception",
  },
  {
    id: "reassess_after_verification",
    from: ["AWAITING_VERIFICATION"],
    to: "AWAITING_DECISION",
    label: "Reassess the approach",
    guidance: "Use when verification shows the approved approach itself is wrong.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "decision",
  },
  {
    id: "accept",
    from: ["VERIFIED"],
    to: "ACCEPTED",
    label: "Accept work",
    guidance: "Human acceptance is the final authority. Re-verifies the requirements at accept time.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["acceptance_ready"],
    tone: "close",
  },
  {
    id: "reject_proposal",
    from: ["FINDINGS_READY", "AWAITING_DECISION"],
    to: "REJECTED",
    label: "Reject proposal",
    guidance: "Reject the proposed direction. Record the reason so it is not proposed again blindly.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "close",
  },
  {
    id: "block",
    from: BLOCKABLE,
    to: "BLOCKED",
    label: "Block",
    guidance: "Record exactly what is blocking progress and who can unblock it.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "exception",
  },
  {
    id: "unblock",
    from: ["BLOCKED"],
    to: null,
    label: "Unblock",
    guidance: "Return to the state the issue was blocked from.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "advance",
  },
  {
    id: "fail",
    from: ["AUTHORIZED", "INVESTIGATING", "IMPLEMENTING", "AWAITING_VERIFICATION"],
    to: "FAILED",
    label: "Mark failed",
    guidance: "Record the failure reason; record the failed approach separately for future agents.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "exception",
  },
  {
    id: "cancel",
    from: CANCELLABLE,
    to: "CANCELLED",
    label: "Cancel",
    guidance: "Cancel the issue. Cancelled issues are terminal; capture a new observation to restart.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "close",
  },
  {
    id: "reopen",
    from: ["ACCEPTED", "VERIFIED", "REJECTED", "FAILED"],
    to: "REOPENED",
    label: "Reopen",
    guidance: "Reopen with a reason. New work still requires a decision and authorization.",
    actorTypes: ["human"],
    requiresReason: true,
    guards: [],
    tone: "exception",
  },
  {
    id: "retriage",
    from: ["REOPENED"],
    to: "NEEDS_INVESTIGATION",
    label: "Send back to investigation",
    guidance: "Reopened work normally needs fresh investigation before new implementation.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: [],
    tone: "advance",
  },
  {
    id: "reauthorize",
    from: ["REOPENED"],
    to: "AUTHORIZED",
    label: "Re-authorize implementation",
    guidance: "Requires an accepted decision and an active implementation authorization.",
    actorTypes: ["human"],
    requiresReason: false,
    guards: ["accepted_decision", "implementation_authorization"],
    tone: "decision",
  },
];

export function transitionsFrom(state: IssueState): TransitionDefinition[] {
  return TRANSITIONS.filter((transition) => transition.from.includes(state));
}

export function findTransition(id: string): TransitionDefinition | undefined {
  return TRANSITIONS.find((transition) => transition.id === id);
}

export function resolveTransitionTarget(transition: TransitionDefinition, issue: Issue): IssueState {
  if (transition.to) return transition.to;
  return issue.blockedFromState ?? "NEEDS_INVESTIGATION";
}

export function isTerminal(state: IssueState): boolean {
  return state === "CANCELLED";
}

export function actorMayTransition(transition: TransitionDefinition, actorType: ActorType): boolean {
  return transition.actorTypes.includes(actorType);
}
