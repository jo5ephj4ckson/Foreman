import type { AuthorizedAction, AuthorizationScope, AgentRunKind } from "@/domain/types";

/**
 * Least-privilege defaults for each authorization scope.
 *
 * Defaults deliberately exclude deploy, credentials and network writes. A human
 * can grant those explicitly, and doing so is audited at a higher visibility.
 */
export const DEFAULT_SCOPE_ACTIONS: Record<AuthorizationScope, AuthorizedAction[]> = {
  investigation: ["read_project_data", "read_files", "run_readonly_commands"],
  research: ["read_project_data", "network_read"],
  implementation: ["read_project_data", "read_files", "modify_files", "run_tests"],
  verification: ["read_project_data", "read_files", "run_readonly_commands", "run_tests"],
  review: ["read_project_data", "read_files", "run_readonly_commands"],
};

/** Actions that materially expand blast radius; granting them is always explicit. */
export const SENSITIVE_ACTIONS: AuthorizedAction[] = [
  "modify_files",
  "network_write",
  "deploy",
  "use_credentials",
  "run_commands",
];

export const ACTION_LABELS: Record<AuthorizedAction, string> = {
  read_project_data: "Read project data",
  read_files: "Read files",
  run_readonly_commands: "Run read-only commands",
  network_read: "Read network resources",
  modify_files: "Modify files",
  run_commands: "Run commands (may have side effects)",
  run_tests: "Run tests",
  network_write: "Write to network resources",
  deploy: "Deploy",
  use_credentials: "Use credentials",
};

export const SCOPE_LABELS: Record<AuthorizationScope, string> = {
  investigation: "Investigation",
  research: "Research",
  implementation: "Implementation",
  verification: "Verification",
  review: "Review",
};

export const SCOPE_DESCRIPTIONS: Record<AuthorizationScope, string> = {
  investigation:
    "Read and analyze only. Does not authorize changing the project, running side-effecting commands, or deploying.",
  research: "Gather external information (read-only network). Does not authorize code changes.",
  implementation: "Change the project within the stated scope, after an accepted decision.",
  verification: "Independently check work. Does not authorize fixing it.",
  review: "Review code or behavior and report findings. Does not authorize changes.",
};

/** Which run kinds each authorization scope can cover. */
export const SCOPES_FOR_RUN_KIND: Record<AgentRunKind, AuthorizationScope[]> = {
  investigation: ["investigation"],
  research: ["research", "investigation"],
  implementation: ["implementation"],
  verification: ["verification"],
  review: ["review", "verification"],
};

export const RUN_KIND_LABELS: Record<AgentRunKind, string> = {
  investigation: "Investigation",
  implementation: "Implementation",
  verification: "Verification",
  review: "Review",
  research: "Research",
};

export const RUN_KIND_PURPOSE: Record<AgentRunKind, string> = {
  investigation: "Determine facts and locate the relevant behavior. Do not change the project.",
  implementation: "Implement only the approved solution inside the authorized scope.",
  verification: "Independently verify the claimed work; do not trust prior claims.",
  review: "Critique the approach or the work; do not change the project.",
  research: "Gather external evidence. Do not change the project.",
};

/**
 * Issue states in which a given run kind may be prepared. This prevents, for
 * example, delegating implementation work before a human authorization exists.
 */
export const STATES_FOR_RUN_KIND: Record<AgentRunKind, string[]> = {
  investigation: ["NEEDS_INVESTIGATION", "INVESTIGATING", "FINDINGS_READY", "REOPENED", "BLOCKED"],
  research: [
    "NEEDS_INVESTIGATION",
    "INVESTIGATING",
    "FINDINGS_READY",
    "AWAITING_DECISION",
    "AUTHORIZED",
    "REOPENED",
  ],
  // An implementation package may be prepared while AUTHORIZED (so a human can
  // review it before starting), but it can only be dispatched once the human
  // has explicitly begun implementation.
  implementation: ["AUTHORIZED", "IMPLEMENTING"],
  verification: ["AWAITING_VERIFICATION"],
  review: ["FINDINGS_READY", "AWAITING_DECISION", "AUTHORIZED", "IMPLEMENTING", "AWAITING_VERIFICATION"],
};

/** Stricter states for dispatch. Preparing is not permission to start work. */
export const DISPATCH_STATES_FOR_RUN_KIND: Record<AgentRunKind, string[]> = {
  ...STATES_FOR_RUN_KIND,
  implementation: ["IMPLEMENTING"],
};

export function isSensitiveAction(action: AuthorizedAction): boolean {
  return SENSITIVE_ACTIONS.includes(action);
}
