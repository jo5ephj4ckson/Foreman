/**
 * Versioned SQL migrations. Append-only: never edit a migration that has been
 * applied by anyone; add a new numbered migration instead.
 *
 * All migrations run inside a transaction together with their
 * `schema_migrations` row, so a partial schema is impossible.
 */

export interface Migration {
  id: number;
  name: string;
  sql: string;
}

const MIGRATION_0001 = `
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  mission TEXT NOT NULL,
  description TEXT,
  project_type TEXT NOT NULL DEFAULT 'software',
  status TEXT NOT NULL DEFAULT 'active',
  repo_reference TEXT,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE project_constraints (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  statement TEXT NOT NULL,
  rationale TEXT,
  category TEXT NOT NULL DEFAULT 'non_negotiable',
  status TEXT NOT NULL DEFAULT 'active',
  superseded_by_id TEXT,
  source TEXT NOT NULL DEFAULT 'human',
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_constraints_project ON project_constraints(project_id, status);

CREATE TABLE observations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  raw_text TEXT NOT NULL,
  captured_by_type TEXT NOT NULL,
  captured_by_id TEXT NOT NULL,
  captured_at TEXT NOT NULL,
  source_channel TEXT NOT NULL DEFAULT 'ui',
  status TEXT NOT NULL DEFAULT 'captured',
  issue_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_observations_project ON observations(project_id, created_at);

CREATE TABLE observation_interpretations (
  id TEXT PRIMARY KEY,
  observation_id TEXT NOT NULL REFERENCES observations(id),
  project_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  observed_behavior TEXT,
  expected_behavior TEXT,
  known_exceptions TEXT,
  required_investigation TEXT,
  assumptions TEXT NOT NULL DEFAULT '[]',
  provenance TEXT NOT NULL,
  author_type TEXT NOT NULL,
  author_id TEXT NOT NULL,
  model TEXT,
  is_current INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'proposed',
  supersedes_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_interpretations_observation ON observation_interpretations(observation_id, is_current);

-- The original human wording can never be rewritten. Interpretations live in
-- their own table; corrections create new rows.
CREATE TRIGGER trg_observations_raw_text_immutable
BEFORE UPDATE OF raw_text ON observations
WHEN OLD.raw_text <> NEW.raw_text
BEGIN
  SELECT RAISE(ABORT, 'observation raw_text is immutable');
END;

CREATE TRIGGER trg_observations_no_delete
BEFORE DELETE ON observations
BEGIN
  SELECT RAISE(ABORT, 'observations cannot be deleted; discard them instead');
END;

CREATE TABLE issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  observation_id TEXT,
  title TEXT NOT NULL,
  issue_kind TEXT NOT NULL DEFAULT 'defect',
  state TEXT NOT NULL DEFAULT 'CAPTURED',
  state_entered_at TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'medium',
  problem_statement TEXT NOT NULL,
  expected_behavior TEXT,
  known_exceptions TEXT,
  required_investigation TEXT,
  requires_human_verification INTEGER NOT NULL DEFAULT 1,
  human_verification_waived_by_decision_id TEXT,
  blocked_reason TEXT,
  blocked_from_state TEXT,
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_issues_project_state ON issues(project_id, state);
CREATE INDEX idx_issues_project_created ON issues(project_id, created_at);

CREATE TABLE issue_transitions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT,
  authorization_id TEXT,
  guard_summary TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_transitions_issue ON issue_transitions(issue_id, created_at);

CREATE TRIGGER trg_transitions_immutable_update
BEFORE UPDATE ON issue_transitions
BEGIN
  SELECT RAISE(ABORT, 'issue transitions are append-only');
END;

CREATE TRIGGER trg_transitions_immutable_delete
BEFORE DELETE ON issue_transitions
BEGIN
  SELECT RAISE(ABORT, 'issue transitions are append-only');
END;

CREATE TABLE decisions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  title TEXT NOT NULL,
  context TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',
  decision TEXT NOT NULL,
  rationale TEXT,
  status TEXT NOT NULL DEFAULT 'proposed',
  decided_by_type TEXT,
  decided_by_id TEXT,
  decided_at TEXT,
  supersedes_id TEXT,
  provenance TEXT NOT NULL DEFAULT 'human_provided',
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_decisions_project_status ON decisions(project_id, status);
CREATE INDEX idx_decisions_issue ON decisions(issue_id);

CREATE TABLE authorizations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  scope TEXT NOT NULL,
  statement TEXT NOT NULL,
  permitted_actions TEXT NOT NULL,
  excluded_actions TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  granted_by_type TEXT NOT NULL,
  granted_by_id TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  expires_at TEXT,
  revoked_at TEXT,
  revoked_reason TEXT,
  decision_id TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_authorizations_project ON authorizations(project_id, status);
CREATE INDEX idx_authorizations_issue ON authorizations(issue_id, status);

CREATE TABLE agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  provider_key TEXT NOT NULL,
  description TEXT,
  capabilities TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  trust_level TEXT NOT NULL DEFAULT 'standard',
  config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE task_packages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  agent_run_id TEXT,
  purpose TEXT NOT NULL,
  instructions TEXT NOT NULL,
  sections TEXT NOT NULL,
  rendered_text TEXT NOT NULL,
  token_estimate INTEGER NOT NULL,
  item_count INTEGER NOT NULL,
  authorization_id TEXT,
  excluded TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_packages_issue ON task_packages(issue_id, created_at);

CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  agent_id TEXT NOT NULL REFERENCES agents(id),
  run_kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'prepared',
  authorization_id TEXT,
  task_package_id TEXT,
  instructions TEXT NOT NULL,
  context_text TEXT NOT NULL,
  requested_actions TEXT NOT NULL DEFAULT '[]',
  reported_actions TEXT NOT NULL DEFAULT '[]',
  agent_claim TEXT,
  claim_summary TEXT,
  raw_result TEXT,
  reported_changes TEXT NOT NULL DEFAULT '[]',
  token_usage TEXT,
  cost_usd REAL,
  simulated INTEGER NOT NULL DEFAULT 0,
  error_text TEXT,
  human_feedback TEXT,
  dispatched_at TEXT,
  completed_at TEXT,
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_runs_issue ON agent_runs(issue_id, created_at);
CREATE INDEX idx_runs_project ON agent_runs(project_id, created_at);

CREATE TABLE findings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  agent_run_id TEXT,
  title TEXT NOT NULL,
  statement TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'finding',
  provenance TEXT NOT NULL,
  confidence TEXT,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  contradicts_finding_id TEXT,
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_findings_issue ON findings(issue_id, status);

CREATE TABLE implementations (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  agent_run_id TEXT,
  summary TEXT NOT NULL,
  details TEXT,
  changed_scope TEXT NOT NULL DEFAULT '[]',
  commit_reference TEXT,
  claimed_complete INTEGER NOT NULL DEFAULT 1,
  claim_status TEXT NOT NULL,
  evidence TEXT,
  status TEXT NOT NULL DEFAULT 'claimed',
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_implementations_issue ON implementations(issue_id, created_at);

CREATE TABLE verifications (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  issue_id TEXT NOT NULL REFERENCES issues(id),
  implementation_id TEXT,
  agent_run_id TEXT,
  kind TEXT NOT NULL,
  method TEXT NOT NULL,
  performed_by_type TEXT NOT NULL,
  performed_by_id TEXT NOT NULL,
  result TEXT NOT NULL,
  evidence TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_verifications_issue ON verifications(issue_id, created_at);

CREATE TRIGGER trg_verifications_immutable_update
BEFORE UPDATE ON verifications
BEGIN
  SELECT RAISE(ABORT, 'verifications are append-only; record a new verification');
END;

CREATE TRIGGER trg_verifications_immutable_delete
BEFORE DELETE ON verifications
BEGIN
  SELECT RAISE(ABORT, 'verifications are append-only; record a new verification');
END;

CREATE TABLE failed_approaches (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  agent_run_id TEXT,
  title TEXT NOT NULL,
  approach TEXT NOT NULL,
  why_failed TEXT NOT NULL,
  evidence TEXT,
  provenance TEXT NOT NULL DEFAULT 'human_provided',
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_failed_approaches_project ON failed_approaches(project_id, created_at);

CREATE TABLE contradiction_flags (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL,
  summary TEXT NOT NULL,
  detail TEXT,
  detected_by TEXT NOT NULL,
  related_type TEXT,
  related_id TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolved_by_type TEXT,
  resolved_by_id TEXT,
  resolution_note TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);
CREATE INDEX idx_flags_project_status ON contradiction_flags(project_id, status);
CREATE INDEX idx_flags_issue ON contradiction_flags(issue_id, status);

CREATE TABLE human_tasks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX idx_human_tasks_project ON human_tasks(project_id, status);

CREATE TABLE artifacts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  agent_run_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  reference TEXT,
  content TEXT,
  description TEXT,
  created_by_type TEXT NOT NULL,
  created_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_artifacts_issue ON artifacts(issue_id);

CREATE TABLE knowledge_entries (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  provenance TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  confidence TEXT,
  source_type TEXT NOT NULL,
  source_id TEXT,
  author_type TEXT NOT NULL,
  author_id TEXT NOT NULL,
  issue_id TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  supersedes_id TEXT,
  superseded_by_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_knowledge_project_status ON knowledge_entries(project_id, status);
CREATE INDEX idx_knowledge_project_kind ON knowledge_entries(project_id, kind);

CREATE TABLE activity_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  issue_id TEXT,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_activity_project_created ON activity_events(project_id, created_at);
CREATE INDEX idx_activity_issue_created ON activity_events(issue_id, created_at);

CREATE TRIGGER trg_activity_immutable_update
BEFORE UPDATE ON activity_events
BEGIN
  SELECT RAISE(ABORT, 'activity events are append-only');
END;

CREATE TRIGGER trg_activity_immutable_delete
BEFORE DELETE ON activity_events
BEGIN
  SELECT RAISE(ABORT, 'activity events are append-only');
END;
`;

const MIGRATION_0002 = `
-- Task packages are the exact context an agent received. They are evidence of
-- what was delegated and must never be rewritten after the fact.
CREATE TRIGGER trg_task_packages_immutable_update
BEFORE UPDATE ON task_packages
BEGIN
  SELECT RAISE(ABORT, 'task packages are immutable; prepare a new run instead');
END;

CREATE TRIGGER trg_task_packages_immutable_delete
BEFORE DELETE ON task_packages
BEGIN
  SELECT RAISE(ABORT, 'task packages are immutable; prepare a new run instead');
END;
`;

const MIGRATION_0003 = `
-- Agents are global configuration, so their changes cannot live in a
-- project-scoped activity log. This small append-only registry records who
-- changed what, and the reason supplied for enable/disable.
CREATE TABLE agent_registry_events (
  id TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  action TEXT NOT NULL,
  reason TEXT,
  details TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_agent_registry_created ON agent_registry_events(created_at);

CREATE TRIGGER trg_agent_registry_immutable_update
BEFORE UPDATE ON agent_registry_events
BEGIN
  SELECT RAISE(ABORT, 'agent registry events are append-only');
END;

CREATE TRIGGER trg_agent_registry_immutable_delete
BEFORE DELETE ON agent_registry_events
BEGIN
  SELECT RAISE(ABORT, 'agent registry events are append-only');
END;
`;

export const MIGRATIONS: Migration[] = [
  { id: 1, name: "initial_schema", sql: MIGRATION_0001 },
  { id: 2, name: "immutable_task_packages", sql: MIGRATION_0002 },
  { id: 3, name: "agent_registry_audit", sql: MIGRATION_0003 },
];

export function latestMigrationId(): number {
  return MIGRATIONS.reduce((max, migration) => Math.max(max, migration.id), 0);
}
