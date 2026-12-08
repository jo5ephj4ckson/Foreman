/**
 * Row shapes are snake_case (as stored) and mappers convert them to the
 * camelCase domain types. Keeping the conversion in one file means services
 * never depend on column naming and JSON columns are parsed in one place.
 */

import type {
  ActivityEvent,
  Agent,
  AgentRun,
  Artifact,
  Authorization,
  ContextPackageSection,
  ContradictionFlag,
  Decision,
  DecisionOption,
  FailedApproach,
  Finding,
  HumanTask,
  Implementation,
  Issue,
  GuardSummaryItem,
  IssueKind,
  IssueState,
  IssueTransition,
  KnowledgeEntry,
  Observation,
  ObservationInterpretation,
  Project,
  ProjectConstraint,
  Severity,
  TaskPackage,
  Verification,
} from "@/domain/types";
import type {
  ActorType,
  AgentClaim,
  AgentRole,
  AgentRunKind,
  AgentRunStatus,
  ArtifactKind,
  AuthorizationScope,
  AuthorizationStatus,
  AuthorizedAction,
  Confidence,
  ConstraintCategory,
  ConstraintStatus,
  ContradictionKind,
  ContradictionStatus,
  DecisionStatus,
  FindingKind,
  FindingStatus,
  HumanTaskStatus,
  ImplementationClaimStatus,
  ImplementationStatus,
  InterpretationStatus,
  KnowledgeKind,
  KnowledgeStatus,
  ObservationSource,
  ObservationStatus,
  ProjectStatus,
  ProjectType,
  Provenance,
  SourceType,
  VerificationKind,
  VerificationPerformer,
  VerificationResult,
} from "@/domain/types";

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string" || value.length === 0) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function parseArray<T>(value: unknown): T[] {
  const parsed = parseJson<unknown>(value, []);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}

function bool(value: unknown): boolean {
  return Number(value) === 1;
}

export interface ProjectRow {
  id: string;
  name: string;
  slug: string;
  mission: string;
  description: string | null;
  project_type: string;
  status: string;
  repo_reference: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    mission: row.mission,
    description: row.description,
    projectType: row.project_type as ProjectType,
    status: row.status as ProjectStatus,
    repoReference: row.repo_reference,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ConstraintRow {
  id: string;
  project_id: string;
  statement: string;
  rationale: string | null;
  category: string;
  status: string;
  superseded_by_id: string | null;
  source: string;
  created_by: string;
  created_at: string;
}

export function toConstraint(row: ConstraintRow): ProjectConstraint {
  return {
    id: row.id,
    projectId: row.project_id,
    statement: row.statement,
    rationale: row.rationale,
    category: row.category as ConstraintCategory,
    status: row.status as ConstraintStatus,
    supersededById: row.superseded_by_id,
    source: "human",
    createdBy: row.created_by,
    createdAt: row.created_at,
  };
}

export interface KnowledgeRow {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  body: string;
  provenance: string;
  status: string;
  confidence: string | null;
  source_type: string;
  source_id: string | null;
  author_type: string;
  author_id: string;
  issue_id: string | null;
  tags: string;
  supersedes_id: string | null;
  superseded_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export function toKnowledge(row: KnowledgeRow): KnowledgeEntry {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind as KnowledgeKind,
    title: row.title,
    body: row.body,
    provenance: row.provenance as Provenance,
    status: row.status as KnowledgeStatus,
    confidence: (row.confidence as Confidence | null) ?? null,
    sourceType: row.source_type as SourceType,
    sourceId: row.source_id,
    authorType: row.author_type as ActorType,
    authorId: row.author_id,
    issueId: row.issue_id,
    tags: parseArray<string>(row.tags),
    supersedesId: row.supersedes_id,
    supersededById: row.superseded_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ObservationRow {
  id: string;
  project_id: string;
  raw_text: string;
  captured_by_type: string;
  captured_by_id: string;
  captured_at: string;
  source_channel: string;
  status: string;
  issue_id: string | null;
  created_at: string;
}

export function toObservation(row: ObservationRow): Observation {
  return {
    id: row.id,
    projectId: row.project_id,
    rawText: row.raw_text,
    capturedByType: row.captured_by_type as ActorType,
    capturedById: row.captured_by_id,
    capturedAt: row.captured_at,
    sourceChannel: row.source_channel as ObservationSource,
    status: row.status as ObservationStatus,
    issueId: row.issue_id,
    createdAt: row.created_at,
  };
}

export interface InterpretationRow {
  id: string;
  observation_id: string;
  project_id: string;
  summary: string;
  observed_behavior: string | null;
  expected_behavior: string | null;
  known_exceptions: string | null;
  required_investigation: string | null;
  assumptions: string;
  provenance: string;
  author_type: string;
  author_id: string;
  model: string | null;
  is_current: number;
  status: string;
  supersedes_id: string | null;
  created_at: string;
}

export function toInterpretation(row: InterpretationRow): ObservationInterpretation {
  return {
    id: row.id,
    observationId: row.observation_id,
    projectId: row.project_id,
    summary: row.summary,
    observedBehavior: row.observed_behavior,
    expectedBehavior: row.expected_behavior,
    knownExceptions: row.known_exceptions,
    requiredInvestigation: row.required_investigation,
    assumptions: parseArray<string>(row.assumptions),
    provenance: row.provenance as Provenance,
    authorType: row.author_type as ActorType,
    authorId: row.author_id,
    model: row.model,
    isCurrent: bool(row.is_current),
    status: row.status as InterpretationStatus,
    supersedesId: row.supersedes_id,
    createdAt: row.created_at,
  };
}

export interface IssueRow {
  id: string;
  project_id: string;
  observation_id: string | null;
  title: string;
  issue_kind: string;
  state: string;
  state_entered_at: string;
  severity: string;
  problem_statement: string;
  expected_behavior: string | null;
  known_exceptions: string | null;
  required_investigation: string | null;
  requires_human_verification: number;
  human_verification_waived_by_decision_id: string | null;
  blocked_reason: string | null;
  blocked_from_state: string | null;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export function toIssue(row: IssueRow): Issue {
  return {
    id: row.id,
    projectId: row.project_id,
    observationId: row.observation_id,
    title: row.title,
    issueKind: row.issue_kind as IssueKind,
    state: row.state as IssueState,
    stateEnteredAt: row.state_entered_at,
    severity: row.severity as Severity,
    problemStatement: row.problem_statement,
    expectedBehavior: row.expected_behavior,
    knownExceptions: row.known_exceptions,
    requiredInvestigation: row.required_investigation,
    requiresHumanVerification: bool(row.requires_human_verification),
    humanVerificationWaivedByDecisionId: row.human_verification_waived_by_decision_id,
    blockedReason: row.blocked_reason,
    blockedFromState: (row.blocked_from_state as IssueState | null) ?? null,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface TransitionRow {
  id: string;
  project_id: string;
  issue_id: string;
  from_state: string;
  to_state: string;
  actor_type: string;
  actor_id: string;
  reason: string | null;
  authorization_id: string | null;
  guard_summary: string;
  created_at: string;
}

export function toTransition(row: TransitionRow): IssueTransition {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    fromState: row.from_state as IssueState,
    toState: row.to_state as IssueState,
    actorType: row.actor_type as ActorType,
    actorId: row.actor_id,
    reason: row.reason,
    authorizationId: row.authorization_id,
    guardSummary: parseArray<GuardSummaryItem>(row.guard_summary),
    createdAt: row.created_at,
  };
}

export interface DecisionRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  title: string;
  context: string;
  options: string;
  decision: string;
  rationale: string | null;
  status: string;
  decided_by_type: string | null;
  decided_by_id: string | null;
  decided_at: string | null;
  supersedes_id: string | null;
  provenance: string;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export function toDecision(row: DecisionRow): Decision {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    title: row.title,
    context: row.context,
    options: parseArray<DecisionOption>(row.options),
    decision: row.decision,
    rationale: row.rationale,
    status: row.status as DecisionStatus,
    decidedByType: (row.decided_by_type as ActorType | null) ?? null,
    decidedById: row.decided_by_id,
    decidedAt: row.decided_at,
    supersedesId: row.supersedes_id,
    provenance: row.provenance as Provenance,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface AuthorizationRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  scope: string;
  statement: string;
  permitted_actions: string;
  excluded_actions: string;
  status: string;
  granted_by_type: string;
  granted_by_id: string;
  granted_at: string;
  expires_at: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  decision_id: string | null;
  created_at: string;
}

export function toAuthorization(row: AuthorizationRow): Authorization {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    scope: row.scope as AuthorizationScope,
    statement: row.statement,
    permittedActions: parseArray<AuthorizedAction>(row.permitted_actions),
    excludedActions: parseArray<AuthorizedAction>(row.excluded_actions),
    status: row.status as AuthorizationStatus,
    grantedByType: row.granted_by_type as ActorType,
    grantedById: row.granted_by_id,
    grantedAt: row.granted_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    revokedReason: row.revoked_reason,
    decisionId: row.decision_id,
    createdAt: row.created_at,
  };
}

export interface AgentRow {
  id: string;
  name: string;
  role: string;
  provider_key: string;
  description: string | null;
  capabilities: string;
  enabled: number;
  trust_level: string;
  config: string;
  created_at: string;
}

export function toAgent(row: AgentRow): Agent {
  return {
    id: row.id,
    name: row.name,
    role: row.role as AgentRole,
    providerKey: row.provider_key,
    description: row.description,
    capabilities: parseArray<string>(row.capabilities),
    enabled: bool(row.enabled),
    trustLevel: row.trust_level as Agent["trustLevel"],
    config: parseJson<Record<string, unknown>>(row.config, {}),
    createdAt: row.created_at,
  };
}

export interface RunRow {
  id: string;
  project_id: string;
  issue_id: string;
  agent_id: string;
  run_kind: string;
  status: string;
  authorization_id: string | null;
  task_package_id: string | null;
  instructions: string;
  context_text: string;
  requested_actions: string;
  reported_actions: string;
  agent_claim: string | null;
  claim_summary: string | null;
  raw_result: string | null;
  reported_changes: string;
  token_usage: string | null;
  cost_usd: number | null;
  simulated: number;
  error_text: string | null;
  human_feedback: string | null;
  dispatched_at: string | null;
  completed_at: string | null;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
  updated_at: string;
}

export function toRun(row: RunRow): AgentRun {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentId: row.agent_id,
    runKind: row.run_kind as AgentRunKind,
    status: row.status as AgentRunStatus,
    authorizationId: row.authorization_id,
    taskPackageId: row.task_package_id,
    instructions: row.instructions,
    contextText: row.context_text,
    requestedActions: parseArray<AuthorizedAction>(row.requested_actions),
    reportedActions: parseArray<AuthorizedAction>(row.reported_actions),
    agentClaim: (row.agent_claim as AgentClaim | null) ?? null,
    claimSummary: row.claim_summary,
    rawResult: row.raw_result,
    reportedChanges: parseArray<string>(row.reported_changes),
    tokenUsage: row.token_usage
      ? parseJson<AgentRun["tokenUsage"]>(row.token_usage, null)
      : null,
    costUsd: row.cost_usd,
    simulated: bool(row.simulated),
    errorText: row.error_text,
    humanFeedback: row.human_feedback,
    dispatchedAt: row.dispatched_at,
    completedAt: row.completed_at,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface TaskPackageRow {
  id: string;
  project_id: string;
  issue_id: string;
  agent_run_id: string | null;
  purpose: string;
  instructions: string;
  sections: string;
  rendered_text: string;
  token_estimate: number;
  item_count: number;
  authorization_id: string | null;
  excluded: string;
  created_at: string;
}

export function toTaskPackage(row: TaskPackageRow): TaskPackage {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentRunId: row.agent_run_id,
    purpose: row.purpose,
    instructions: row.instructions,
    sections: parseArray<ContextPackageSection>(row.sections),
    renderedText: row.rendered_text,
    tokenEstimate: Number(row.token_estimate),
    itemCount: Number(row.item_count),
    authorizationId: row.authorization_id,
    excluded: parseArray<string>(row.excluded),
    createdAt: row.created_at,
  };
}

export interface FindingRow {
  id: string;
  project_id: string;
  issue_id: string;
  agent_run_id: string | null;
  title: string;
  statement: string;
  kind: string;
  provenance: string;
  confidence: string | null;
  evidence: string | null;
  status: string;
  contradicts_finding_id: string | null;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
}

export function toFinding(row: FindingRow): Finding {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentRunId: row.agent_run_id,
    title: row.title,
    statement: row.statement,
    kind: row.kind as FindingKind,
    provenance: row.provenance as Provenance,
    confidence: (row.confidence as Confidence | null) ?? null,
    evidence: row.evidence,
    status: row.status as FindingStatus,
    contradictsFindingId: row.contradicts_finding_id,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
  };
}

export interface ImplementationRow {
  id: string;
  project_id: string;
  issue_id: string;
  agent_run_id: string | null;
  summary: string;
  details: string | null;
  changed_scope: string;
  commit_reference: string | null;
  claimed_complete: number;
  claim_status: string;
  evidence: string | null;
  status: string;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
}

export function toImplementation(row: ImplementationRow): Implementation {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentRunId: row.agent_run_id,
    summary: row.summary,
    details: row.details,
    changedScope: parseArray<string>(row.changed_scope),
    commitReference: row.commit_reference,
    claimedComplete: bool(row.claimed_complete),
    claimStatus: row.claim_status as ImplementationClaimStatus,
    evidence: row.evidence,
    status: row.status as ImplementationStatus,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
  };
}

export interface VerificationRow {
  id: string;
  project_id: string;
  issue_id: string;
  implementation_id: string | null;
  agent_run_id: string | null;
  kind: string;
  method: string;
  performed_by_type: string;
  performed_by_id: string;
  result: string;
  evidence: string | null;
  notes: string | null;
  created_at: string;
}

export function toVerification(row: VerificationRow): Verification {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    implementationId: row.implementation_id,
    agentRunId: row.agent_run_id,
    kind: row.kind as VerificationKind,
    method: row.method,
    performedByType: row.performed_by_type as VerificationPerformer,
    performedById: row.performed_by_id,
    result: row.result as VerificationResult,
    evidence: row.evidence,
    notes: row.notes,
    createdAt: row.created_at,
  };
}

export interface FailedApproachRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  agent_run_id: string | null;
  title: string;
  approach: string;
  why_failed: string;
  evidence: string | null;
  provenance: string;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
}

export function toFailedApproach(row: FailedApproachRow): FailedApproach {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentRunId: row.agent_run_id,
    title: row.title,
    approach: row.approach,
    whyFailed: row.why_failed,
    evidence: row.evidence,
    provenance: row.provenance as Provenance,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
  };
}

export interface FlagRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  kind: string;
  severity: string;
  summary: string;
  detail: string | null;
  detected_by: string;
  related_type: string | null;
  related_id: string | null;
  status: string;
  resolved_by_type: string | null;
  resolved_by_id: string | null;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
}

export function toFlag(row: FlagRow): ContradictionFlag {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    kind: row.kind as ContradictionKind,
    severity: row.severity as ContradictionFlag["severity"],
    summary: row.summary,
    detail: row.detail,
    detectedBy: row.detected_by as ContradictionFlag["detectedBy"],
    relatedType: row.related_type,
    relatedId: row.related_id,
    status: row.status as ContradictionStatus,
    resolvedByType: (row.resolved_by_type as ActorType | null) ?? null,
    resolvedById: row.resolved_by_id,
    resolutionNote: row.resolution_note,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

export interface HumanTaskRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  title: string;
  detail: string | null;
  status: string;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
  completed_at: string | null;
}

export function toHumanTask(row: HumanTaskRow): HumanTask {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    title: row.title,
    detail: row.detail,
    status: row.status as HumanTaskStatus,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export interface ArtifactRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  agent_run_id: string | null;
  name: string;
  kind: string;
  reference: string | null;
  content: string | null;
  description: string | null;
  created_by_type: string;
  created_by_id: string;
  created_at: string;
}

export function toArtifact(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    agentRunId: row.agent_run_id,
    name: row.name,
    kind: row.kind as ArtifactKind,
    reference: row.reference,
    content: row.content,
    description: row.description,
    createdByType: row.created_by_type as ActorType,
    createdById: row.created_by_id,
    createdAt: row.created_at,
  };
}

export interface ActivityRow {
  id: string;
  project_id: string;
  issue_id: string | null;
  actor_type: string;
  actor_id: string;
  action: string;
  summary: string;
  entity_type: string;
  entity_id: string;
  before_json: string | null;
  after_json: string | null;
  metadata: string | null;
  created_at: string;
}

export function toActivity(row: ActivityRow): ActivityEvent {
  return {
    id: row.id,
    projectId: row.project_id,
    issueId: row.issue_id,
    actorType: row.actor_type as ActorType,
    actorId: row.actor_id,
    action: row.action,
    summary: row.summary,
    entityType: row.entity_type,
    entityId: row.entity_id,
    before: row.before_json ? parseJson<unknown>(row.before_json, null) : null,
    after: row.after_json ? parseJson<unknown>(row.after_json, null) : null,
    metadata: row.metadata ? parseJson<Record<string, unknown>>(row.metadata, {}) : null,
    createdAt: row.created_at,
  };
}
