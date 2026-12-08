/**
 * Domain types for Foreman.
 *
 * These types are the shared vocabulary of the application: the database layer
 * maps rows into them, services accept and return them, and the UI renders them.
 * String unions (not numeric enums) keep the persisted schema readable and make
 * migrations additive.
 */

/* ------------------------------------------------------------------ actors */

export const ACTOR_TYPES = ["human", "agent", "system", "tool"] as const;
export type ActorType = (typeof ACTOR_TYPES)[number];

export interface Actor {
  type: ActorType;
  id: string;
  label: string;
}

/** The single human operator of the local MVP. Authentication is not implemented yet. */
export function humanActor(id = "owner", label = "Project Owner"): Actor {
  return { type: "human", id, label };
}

export const SYSTEM_ACTOR: Actor = { type: "system", id: "foreman", label: "Foreman" };

/* ---------------------------------------------------------------- projects */

export const PROJECT_TYPES = ["software", "operations", "research", "creative", "other"] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_STATUSES = ["active", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export interface Project {
  id: string;
  name: string;
  slug: string;
  mission: string;
  description: string | null;
  projectType: ProjectType;
  status: ProjectStatus;
  repoReference: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export const CONSTRAINT_CATEGORIES = [
  "non_negotiable",
  "security",
  "architecture",
  "business",
  "legal",
] as const;
export type ConstraintCategory = (typeof CONSTRAINT_CATEGORIES)[number];

export const CONSTRAINT_STATUSES = ["active", "retired", "superseded"] as const;
export type ConstraintStatus = (typeof CONSTRAINT_STATUSES)[number];

export interface ProjectConstraint {
  id: string;
  projectId: string;
  statement: string;
  rationale: string | null;
  category: ConstraintCategory;
  status: ConstraintStatus;
  supersededById: string | null;
  source: "human";
  createdBy: string;
  createdAt: string;
}

/* --------------------------------------------------------------- knowledge */

export const KNOWLEDGE_KINDS = [
  "mission",
  "goal",
  "architecture_decision",
  "reference",
  "known_behavior",
  "expected_behavior",
  "open_question",
  "investigation_finding",
  "proposed_solution",
  "failed_approach",
  "rejected_approach",
  "verification_result",
  "regression",
  "human_decision",
  "agent_recommendation",
  "pending_work",
  "completed_work",
  "human_task",
  "other",
] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];

/**
 * Where a statement came from and how much authority it carries.
 * `agent_inferred` must never be surfaced or treated as an established fact.
 */
export const PROVENANCES = [
  "human_provided",
  "observed",
  "agent_discovered",
  "agent_inferred",
  "verified",
  "unverified",
  "superseded",
] as const;
export type Provenance = (typeof PROVENANCES)[number];

export const PROVENANCE_LABELS: Record<Provenance, string> = {
  human_provided: "Human provided",
  observed: "Observed",
  agent_discovered: "Agent discovered",
  agent_inferred: "Agent inferred",
  verified: "Verified",
  unverified: "Unverified",
  superseded: "Superseded",
};

export const KNOWLEDGE_STATUSES = ["active", "superseded", "retracted"] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export const CONFIDENCES = ["low", "medium", "high"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

export const SOURCE_TYPES = [
  "human",
  "agent",
  "system",
  "tool",
  "observation",
  "issue",
  "agent_run",
  "verification",
  "decision",
  "project",
  "constraint",
  "knowledge",
  "finding",
  "failed_approach",
  "authorization",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export interface KnowledgeEntry {
  id: string;
  projectId: string;
  kind: KnowledgeKind;
  title: string;
  body: string;
  provenance: Provenance;
  status: KnowledgeStatus;
  confidence: Confidence | null;
  sourceType: SourceType;
  sourceId: string | null;
  authorType: ActorType;
  authorId: string;
  issueId: string | null;
  tags: string[];
  supersedesId: string | null;
  supersededById: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ------------------------------------------------------------ observations */

export const OBSERVATION_STATUSES = ["captured", "linked", "discarded"] as const;
export type ObservationStatus = (typeof OBSERVATION_STATUSES)[number];

export const OBSERVATION_SOURCES = ["ui", "import", "agent_report", "api"] as const;
export type ObservationSource = (typeof OBSERVATION_SOURCES)[number];

export interface Observation {
  id: string;
  projectId: string;
  /** Verbatim human wording. Immutable: protected by a database trigger. */
  rawText: string;
  capturedByType: ActorType;
  capturedById: string;
  capturedAt: string;
  sourceChannel: ObservationSource;
  status: ObservationStatus;
  issueId: string | null;
  createdAt: string;
}

export const INTERPRETATION_STATUSES = ["proposed", "confirmed", "superseded", "rejected"] as const;
export type InterpretationStatus = (typeof INTERPRETATION_STATUSES)[number];

/**
 * A structured reading of an observation. Always stored separately from the raw
 * wording, with its own author, provenance and model reference.
 */
export interface ObservationInterpretation {
  id: string;
  observationId: string;
  projectId: string;
  summary: string;
  observedBehavior: string | null;
  expectedBehavior: string | null;
  knownExceptions: string | null;
  requiredInvestigation: string | null;
  assumptions: string[];
  provenance: Provenance;
  authorType: ActorType;
  authorId: string;
  model: string | null;
  isCurrent: boolean;
  status: InterpretationStatus;
  supersedesId: string | null;
  createdAt: string;
}

/* ------------------------------------------------------------------ issues */

export const ISSUE_STATES = [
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
  "BLOCKED",
  "FAILED",
  "REJECTED",
  "CANCELLED",
  "REOPENED",
] as const;
export type IssueState = (typeof ISSUE_STATES)[number];

export const ISSUE_KINDS = [
  "defect",
  "investigation",
  "change_request",
  "task",
  "decision_request",
  "risk",
] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Issue {
  id: string;
  projectId: string;
  observationId: string | null;
  title: string;
  issueKind: IssueKind;
  state: IssueState;
  stateEnteredAt: string;
  severity: Severity;
  problemStatement: string;
  expectedBehavior: string | null;
  knownExceptions: string | null;
  requiredInvestigation: string | null;
  requiresHumanVerification: boolean;
  humanVerificationWaivedByDecisionId: string | null;
  blockedReason: string | null;
  blockedFromState: IssueState | null;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

export interface IssueTransition {
  id: string;
  projectId: string;
  issueId: string;
  fromState: IssueState;
  toState: IssueState;
  actorType: ActorType;
  actorId: string;
  reason: string | null;
  authorizationId: string | null;
  guardSummary: GuardSummaryItem[];
  createdAt: string;
}

export interface GuardSummaryItem {
  guard: string;
  ok: boolean;
  message: string;
}

/* --------------------------------------------------------------- decisions */

export const DECISION_STATUSES = ["proposed", "accepted", "rejected", "superseded"] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export interface DecisionOption {
  label: string;
  pros?: string;
  cons?: string;
}

export interface Decision {
  id: string;
  projectId: string;
  issueId: string | null;
  title: string;
  context: string;
  options: DecisionOption[];
  decision: string;
  rationale: string | null;
  status: DecisionStatus;
  decidedByType: ActorType | null;
  decidedById: string | null;
  decidedAt: string | null;
  supersedesId: string | null;
  provenance: Provenance;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

/* ---------------------------------------------------------- authorization */

export const AUTHORIZATION_SCOPES = [
  "investigation",
  "research",
  "implementation",
  "verification",
  "review",
] as const;
export type AuthorizationScope = (typeof AUTHORIZATION_SCOPES)[number];

export const AUTHORIZED_ACTIONS = [
  "read_project_data",
  "read_files",
  "run_readonly_commands",
  "network_read",
  "modify_files",
  "run_commands",
  "run_tests",
  "network_write",
  "deploy",
  "use_credentials",
] as const;
export type AuthorizedAction = (typeof AUTHORIZED_ACTIONS)[number];

export const AUTHORIZATION_STATUSES = ["active", "revoked", "expired"] as const;
export type AuthorizationStatus = (typeof AUTHORIZATION_STATUSES)[number];

export interface Authorization {
  id: string;
  projectId: string;
  issueId: string | null;
  scope: AuthorizationScope;
  statement: string;
  permittedActions: AuthorizedAction[];
  excludedActions: AuthorizedAction[];
  status: AuthorizationStatus;
  grantedByType: ActorType;
  grantedById: string;
  grantedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  revokedReason: string | null;
  decisionId: string | null;
  createdAt: string;
}

/* ------------------------------------------------------------------ agents */

export const AGENT_ROLES = [
  "coding",
  "research",
  "audit",
  "security",
  "testing",
  "documentation",
  "visual",
  "reasoning",
  "general",
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export interface Agent {
  id: string;
  name: string;
  role: AgentRole;
  providerKey: string;
  description: string | null;
  capabilities: string[];
  enabled: boolean;
  trustLevel: "restricted" | "standard" | "elevated";
  config: Record<string, unknown>;
  createdAt: string;
}

export const RUN_KINDS = [
  "investigation",
  "implementation",
  "verification",
  "review",
  "research",
] as const;
export type AgentRunKind = (typeof RUN_KINDS)[number];

export const RUN_STATUSES = ["prepared", "dispatched", "result_recorded", "failed", "cancelled"] as const;
export type AgentRunStatus = (typeof RUN_STATUSES)[number];

export const AGENT_CLAIMS = ["succeeded", "failed", "partial", "unknown"] as const;
export type AgentClaim = (typeof AGENT_CLAIMS)[number];

export interface AgentRun {
  id: string;
  projectId: string;
  issueId: string;
  agentId: string;
  runKind: AgentRunKind;
  status: AgentRunStatus;
  authorizationId: string | null;
  taskPackageId: string | null;
  instructions: string;
  contextText: string;
  requestedActions: AuthorizedAction[];
  reportedActions: AuthorizedAction[];
  agentClaim: AgentClaim | null;
  claimSummary: string | null;
  rawResult: string | null;
  reportedChanges: string[];
  tokenUsage: { input?: number; output?: number; total?: number } | null;
  costUsd: number | null;
  simulated: boolean;
  errorText: string | null;
  humanFeedback: string | null;
  dispatchedAt: string | null;
  completedAt: string | null;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContextPackageItem {
  text: string;
  sourceType: SourceType;
  sourceId: string;
  provenance: Provenance | null;
  note?: string;
}

export interface ContextPackageSection {
  title: string;
  items: ContextPackageItem[];
}

export interface TaskPackage {
  id: string;
  projectId: string;
  issueId: string;
  agentRunId: string | null;
  purpose: string;
  instructions: string;
  sections: ContextPackageSection[];
  renderedText: string;
  tokenEstimate: number;
  itemCount: number;
  authorizationId: string | null;
  excluded: string[];
  createdAt: string;
}

/* ------------------------------------------------- findings / implementation */

export const FINDING_KINDS = ["finding", "root_cause", "risk", "assumption", "open_question"] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];

export const FINDING_STATUSES = ["active", "superseded", "refuted"] as const;
export type FindingStatus = (typeof FINDING_STATUSES)[number];

export interface Finding {
  id: string;
  projectId: string;
  issueId: string;
  agentRunId: string | null;
  title: string;
  statement: string;
  kind: FindingKind;
  provenance: Provenance;
  confidence: Confidence | null;
  evidence: string | null;
  status: FindingStatus;
  contradictsFindingId: string | null;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
}

export const IMPLEMENTATION_CLAIM_STATUSES = [
  "claimed_complete",
  "claimed_partial",
  "claimed_failed",
] as const;
export type ImplementationClaimStatus = (typeof IMPLEMENTATION_CLAIM_STATUSES)[number];

export const IMPLEMENTATION_STATUSES = ["claimed", "superseded", "reverted"] as const;
export type ImplementationStatus = (typeof IMPLEMENTATION_STATUSES)[number];

export interface Implementation {
  id: string;
  projectId: string;
  issueId: string;
  agentRunId: string | null;
  summary: string;
  details: string | null;
  changedScope: string[];
  commitReference: string | null;
  claimedComplete: boolean;
  claimStatus: ImplementationClaimStatus;
  evidence: string | null;
  status: ImplementationStatus;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
}

/* ----------------------------------------------------------- verification */

export const VERIFICATION_KINDS = [
  "automated_test",
  "manual_review",
  "agent_review",
  "human_review",
  "static_analysis",
] as const;
export type VerificationKind = (typeof VERIFICATION_KINDS)[number];

export const VERIFICATION_RESULTS = ["passed", "failed", "inconclusive"] as const;
export type VerificationResult = (typeof VERIFICATION_RESULTS)[number];

export type VerificationPerformer = "human" | "agent" | "tool";

export interface Verification {
  id: string;
  projectId: string;
  issueId: string;
  implementationId: string | null;
  agentRunId: string | null;
  kind: VerificationKind;
  method: string;
  performedByType: VerificationPerformer;
  performedById: string;
  result: VerificationResult;
  evidence: string | null;
  notes: string | null;
  createdAt: string;
}

/* ------------------------------------------------------- failed approaches */

export interface FailedApproach {
  id: string;
  projectId: string;
  issueId: string | null;
  agentRunId: string | null;
  title: string;
  approach: string;
  whyFailed: string;
  evidence: string | null;
  provenance: Provenance;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
}

/* ----------------------------------------------------- contradiction flags */

export const CONTRADICTION_KINDS = [
  "scope_exceeded",
  "claim_vs_verification",
  "constraint_tension",
  "duplicate_failed_approach",
  "conflicting_findings",
  "unauthorized_implementation",
  "unverified_assertion",
  "manual",
] as const;
export type ContradictionKind = (typeof CONTRADICTION_KINDS)[number];

export const CONTRADICTION_STATUSES = ["open", "acknowledged", "dismissed", "resolved"] as const;
export type ContradictionStatus = (typeof CONTRADICTION_STATUSES)[number];

export interface ContradictionFlag {
  id: string;
  projectId: string;
  issueId: string | null;
  kind: ContradictionKind;
  severity: "blocking" | "advisory";
  summary: string;
  detail: string | null;
  detectedBy: "system" | "human" | "agent";
  relatedType: string | null;
  relatedId: string | null;
  status: ContradictionStatus;
  resolvedByType: ActorType | null;
  resolvedById: string | null;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
}

/* ------------------------------------------------------------ human tasks */

export const HUMAN_TASK_STATUSES = ["open", "done", "cancelled"] as const;
export type HumanTaskStatus = (typeof HUMAN_TASK_STATUSES)[number];

export interface HumanTask {
  id: string;
  projectId: string;
  issueId: string | null;
  title: string;
  detail: string | null;
  status: HumanTaskStatus;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
  completedAt: string | null;
}

/* ---------------------------------------------------------------- artifacts */

export const ARTIFACT_KINDS = ["link", "note", "diff", "log", "file_reference", "report"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

export interface Artifact {
  id: string;
  projectId: string;
  issueId: string | null;
  agentRunId: string | null;
  name: string;
  kind: ArtifactKind;
  reference: string | null;
  content: string | null;
  description: string | null;
  createdByType: ActorType;
  createdById: string;
  createdAt: string;
}

/* ----------------------------------------------------------------- activity */

export interface ActivityEvent {
  id: string;
  projectId: string;
  issueId: string | null;
  actorType: ActorType;
  actorId: string;
  action: string;
  summary: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/* ---------------------------------------------------------------- workflow */

export type TransitionActorPolicy = "human" | "any";
