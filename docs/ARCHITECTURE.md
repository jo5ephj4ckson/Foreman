# Foreman — Architecture and Decision Record

Status: first implementation (2026-12-08). This document records the architecture and the
decisions that future coding agents should not reopen without new evidence.

Related: [README](../README.md) · [pre-build plan](IMPLEMENTATION_PLAN.md)

---

## 1. Context and constraints

Foreman is a supervisory layer above AI workers. The first use case is software
development, but the domain is deliberately general: projects, intent, constraints,
observations, investigation, decisions, authorization, work, verification and acceptance.

Constraints that shaped the design:

- local-only, no external infrastructure, no paid services, no credentials;
- real durable persistence with schema evolution from day one;
- strong typing and testability;
- no coupling of the core to one model vendor;
- human authority and provenance are structural, not UI conventions;
- an agent saying “done” must never become completion without independent verification
  and human acceptance.

Non-goals for this pass: real model calls, autonomous execution, multi-user auth,
background queues, repository mutation, deployment, real-time updates.

---

## 2. Principles

1. **Human authority is structural.** Transitions, constraints, acceptance, decisions and
   waivers are human-only. Agents have no service path that advances an issue.
2. **Separate the stages.** Observation, interpretation, investigation, proposal,
   authorization, implementation, verification and acceptance are distinct records. They
   are never collapsed into “ask an agent to fix it”.
3. **Claims are data, not truth.** Agent claims, implementation claims and verification are
   separate rows with separate authors. No code path promotes a claim to a passed check.
4. **Every assertion has provenance.** Inferences stay labelled; verified requires evidence.
5. **Permissions are explicit and scoped.** State never implies permission. A run needs an
   active grant whose actions cover what it will do.
6. **History is append-only.** Corrections are new records; critical history never lives
   only in a chat transcript.
7. **Context is selected, not dumped.** Every delegation uses a focused, snapshotted package.
8. **Least privilege for workers.** No ambient credentials, files, network or deployment.
9. **The domain is provider-neutral.** Provider adapters are an edge, not the core.
10. **Do not fake capabilities.** A control exists only when the behavior behind it exists.

---

## 3. Layers and dependency rule

```
src/app, src/components, src/server
        │  may depend on services and domain
        ▼
src/services
        │  orchestration, persistence, audit, authorization checks
        ▼
src/domain   (pure: types, guards, transitions, policy, provenance, heuristics)
        │  no Next.js, no SQL, no provider SDK
        ▼
src/db       (SQLite wrapper, SQL migrations, row mappers)
```

- `src/domain` has no I/O. It is directly unit-testable.
- `src/services` owns transactions and all business rules. `src/services/index.ts` is the
  composition root: `createForeman()` for tests/scripts and `getForeman()` for the Next.js
  server (cached on `globalThis` across hot reloads).
- `src/app` pages are server components. Mutations are server actions. There is no
  client-side business logic and no client state store.
- `src/agents/providers.ts` defines the provider interface. Services do not import vendor
  SDKs; only the registry knows provider keys.

This keeps a future worker process, CLI or API able to reuse the same services.

---

## 4. Persistence

### Choice

SQLite via Node 24's built-in `node:sqlite`; a thin `ForemanDatabase` interface with
`exec`, `prepare`, `transaction`, `close` and `filePath`. Raw SQL lives only in services
and migrations; rows are mapped into typed domain objects in `src/db/mappers.ts`.

### Why

- Real local durability with zero infrastructure and zero native build.
- Transactions and foreign keys are enough for a single-operator MVP.
- The interface is small enough to replace the driver later (a hosted Postgres adapter
  would implement the same four operations and mappers).
- No ORM avoids hiding schema evolution and query behavior.

### Migrations

Versioned SQL is embedded in `src/db/migrations.ts`; `migrateDatabase()` applies pending
ids in order inside transactions and records them in `schema_migrations`. A fresh install
and an existing install follow the same path. Migrations are forward-only.

### Integrity rules enforced in the database

Triggers reject:

- `UPDATE`/`DELETE` on `activity_events`, `issue_transitions`, `verifications`,
  `task_packages`;
- any change to `observations.raw_text` (including by a future careless service).

Services also have no update/delete APIs for these tables. The database is the backstop,
not the only guard.

### SQLite pragmas

`foreign_keys = ON`, `busy_timeout = 5000`, and for file databases `journal_mode = WAL`,
`synchronous = NORMAL`. Nested service transactions use savepoints, so composition is safe.

---

## 5. Data model

```
Project ──< ProjectConstraint
   │
   ├──< KnowledgeEntry >── issue? (optional link)
   ├──< Observation ──< ObservationInterpretation
   │        │
   │        └── Issue (one observation → at most one issue)
   │
   ├──< Decision >── issue?
   ├──< Authorization >── issue, decision?
   ├──< AgentRun >── Agent, Authorization, TaskPackage
   ├──< Finding >── AgentRun?, contradicts Finding?
   ├──< Implementation >── AgentRun?
   ├──< Verification >── Implementation?, AgentRun?
   ├──< FailedApproach >── AgentRun?
   ├──< ContradictionFlag
   ├──< HumanTask
   ├──< Artifact >── AgentRun?
   └──< ActivityEvent (append-only; also issue-scoped)
Issue ──< IssueTransition, Finding, Implementation, Verification, Decision,
         Authorization, AgentRun, HumanTask, ContradictionFlag, Artifact
```

Key modelling choices:

- **Issue is the single unit of work.** `issueKind` distinguishes defect, investigation,
  change request, task, decision request and risk. One lifecycle, one state machine.
- **Constraints are first-class entities**, not knowledge entries. They are human-only and
  can be superseded or retired without losing the original.
- **KnowledgeEntry is broad but typed.** It covers mission, goals, references, known and
  expected behavior, findings, proposals, decisions, failed/rejected approaches,
  verification results, regressions, pending/completed work and human tasks. `sourceType`
  and `sourceId` preserve where it came from.
- **Observation and interpretation are separate tables.** The raw text is one immutable
  column; interpretations are versioned rows with provenance, assumptions and supersession.
- **Authorization is rich.** Scope, permitted and excluded actions, decision link, expiry
  and revocation are stored, not inferred.
- **TaskPackage snapshots what the agent saw.** Instructions, rendered context, sections,
  item count, token estimate, authorization and exclusions are immutable.
- **AgentRun stores the whole interaction record.** Status, authorization, package,
  requested/reported actions, claim, raw result, changes, tokens/cost, errors, feedback,
  timestamps and the simulated flag.
- **Verification is append-only.** It references the implementation and agent run when
  applicable, and stores who performed it and the evidence.
- **ActivityEvent is the audit spine.** Actor, action, summary, before/after, metadata,
  project and issue. No mutation API.

---

## 6. Workflow and guards

The transition table (`src/domain/workflow/transitions.ts`) is data: id, from-states,
target (or `null` for “return to the previous blocked state”), label, guidance, allowed
actor types, reason requirement, guards and tone. Adding a state or edge is a data change
plus a guard if needed.

Guards (`src/domain/workflow/guards.ts`) are pure functions over a `WorkflowSnapshot`
loaded in one query set:

- `investigation_authorization` — active investigation/research grant;
- `findings_present` — at least one active finding;
- `accepted_decision` — accepted decision linked to the issue;
- `implementation_authorization` — active implementation grant;
- `implementation_claimed` — the latest implementation claim is complete (required both to
  enter verification and to mark work verified, so a later partial claim cannot slip through);
- `passing_verification` — a passing verification created strictly after the latest
  implementation claim (or after acceptance re-check);
- `human_verification` — a human-performed passing verification, unless waived by an
  accepted decision;
- `no_blocking_flags` — no open blocking contradiction flags;
- `acceptance_ready` — the full acceptance precondition set.

`availableTransitions()` returns every edge from the current state with `allowed` and human
readable blockers. The UI renders allowed transitions as controls and blocked ones as
disabled with reasons. A refused transition still writes a `issue.transition_denied` audit
event with the blockers before throwing `InvalidTransitionError`; this is deliberate —
attempted authority matters.

Terminal state: `CANCELLED`. `ACCEPTED`, `VERIFIED`, `REJECTED` and `FAILED` can be reopened
with a reason into `REOPENED`, which has its own paths back to investigation or (with a
fresh accepted decision and grant) authorized implementation.

---

## 7. Authorization model

Scopes and default actions are declared in `src/domain/authorization/scopes.ts`:

| Scope | Default actions | Notes |
| --- | --- | --- |
| investigation | read project data, read files, read-only commands | no changes, no deploy |
| research | read project data, network read | no changes |
| implementation | read project data, read files, modify files, run commands, run tests | requires accepted decision; must include `modify_files` |
| verification | read project data, read files, read-only commands, run tests | cannot fix |
| review | read project data, read files, read-only commands | cannot patch |

Enforcement is layered:

1. **Grant** — validate scope/actions, reject side-effecting actions in non-implementation
   scopes, require an accepted decision for implementation.
2. **Prepare run** — authorization must exist (explicit or auto-selected), be active, cover
   the run kind and include every action the run requires. The package records the grant.
3. **Dispatch** — re-check authorization activity and issue state.
4. **Record result** — reported actions are compared with the grant. Missing permissions
   produce a blocking `scope_exceeded` flag; the result is still stored verbatim.
5. **Record implementation** — no active implementation grant produces a blocking
   `unauthorized_implementation` flag; a simulated source run produces a blocking
   `unverified_assertion` flag.
6. **Workflow guards** — `no_blocking_flags` keeps those issues from advancing.

Expiry is evaluated at use time (`isAuthorizationActive`). Revocation is immediate for new
preparations and dispatches. Existing task packages retain the authorization id as history.

---

## 8. Provenance rules

`src/domain/provenance.ts` centralises who may write which provenance:

- agents: only `agent_discovered` or `agent_inferred`;
- humans: `human_provided`, `observed`, `unverified`; `verified` only through a passing
  verification (knowledge promotion), never by typing it;
- `superseded` is a state transition, not a provenance to submit.

Interpretations: an agent's reading is forced to `agent_inferred`; a human can confirm it,
but confirmation is a separate human action on a separate record. Superseding a
human-confirmed interpretation is human-only.

Knowledge: superseding creates a new row and marks the old one superseded; retraction keeps
the row with a reason in the audit trail. Context packages include active entries and
report superseded material as excluded notes.

Verification: a passing result needs evidence. `verified` provenance on knowledge requires a
passing verification from the same project. Promotions are human-only.

---

## 9. Context packages and handoffs

`buildContextPackage()` (`src/domain/context-package.ts`) composes sections:

1. project mission and human constraints;
2. the issue, with its original observation quoted verbatim;
3. accepted decisions relevant to the issue (and project-wide decisions);
4. accepted human decisions (including agent-drafted proposals the human accepted);
5. rejected decisions with a warning not to re-propose them without new evidence;
6. active findings with provenance/confidence;
7. the owner's later clarifications (knowledge attached to the issue);
8. project-wide failed approaches, explicitly so they are not repeated;
9. architecture decisions, rejected approaches and regressions;
10. the exact authorization: scope, permitted and forbidden actions;
11. expected result format (summary, claim, findings, actions, changes, evidence, risks).

The package excludes superseded/retracted knowledge and reports it in `excluded`. It is
rendered to text and snapshotted (`TaskPackage`) before dispatch, with an item count and
token estimate. Agents receive a focused package, never the entire project history.

This is the handoff mechanism: discoveries enter project memory as findings/knowledge with
provenance; the next agent receives the relevant subset rather than a transcript.

---

## 10. Agent provider abstraction

```ts
interface AgentProvider {
  key: string;
  label: string;
  description: string;
  executesExternally: boolean;
  simulated: boolean;
  supports(runKind: AgentRunKind): boolean;
  prepare(input: ProviderPrepareInput): PreparedDispatch;
}
```

`prepare()` returns exact instructions plus notes; it does not execute anything in the MVP.

- **manual** — Foreman prepares the package; a human runs it in any external tool, then
  records the raw result and structured claim. `executesExternally: true`.
- **mock** — deterministic test double for tests and demos. `simulated: true`; its runs are
  marked simulated and are rejected as verification evidence and flagged when used to
  support implementation claims.

Agents are a **global registry** (provider, role, capabilities, trust level, enabled).
Runs, authorizations and all work are project-scoped. Registering an agent grants nothing;
permission comes only from an authorization record. Registration, enable and disable events
are recorded in the append-only `agent_registry_events` table with actor and reason, because
that configuration has no single project to scope an activity event to.

Adding a real provider: implement the interface, register the key, and add an optional
execution path (worker) that consumes a prepared run. The core, guards, audit and UI need
no vendor-specific changes. Credentials must be brokered server-side and never written into
packages, logs or project memory.

---

## 11. Verification and acceptance

Stored separately:

1. `AgentRun.agentClaim` — the worker's claim (succeeded/partial/failed/unknown).
2. `Implementation` — claimed changes, claim status, evidence.
3. `Verification` — independent check, append-only, with performer type and evidence.
4. `IssueTransition` to `VERIFIED` — guarded workflow act.
5. `IssueTransition` to `ACCEPTED` — human-only completion.

Additional rules:

- Passing requires evidence; recording a passing check without evidence fails validation.
- Any linked verification run is checked against the verification's project and issue, not
  only when an agent is the performer. A human or tool verification cannot borrow another
  project's run as evidence.
- Agent-performed verification requires a verification/review run from the same issue with a
  recorded result, rejects simulated runs, rejects a passing verification whose run claimed
  failure, and rejects a run completed before the latest implementation claim. A
  dispatched-but-unreturned run is not evidence.
- An implementation claim must cite an implementation run with a recorded result; citing a
  review or investigation run is rejected. Citing a run that did not claim success raises an
  advisory flag instead of silently looking like a clean claim.
- Marking an issue VERIFIED closes its active authorizations, as acceptance, rejection,
  cancellation and failure do. Reopened work therefore needs a fresh human grant instead of
  reusing the authority from the previous attempt.
- Human verification is required by default and is satisfied only by a human-performed
  passing check. A waiver exists in the service layer via an accepted decision; there is no
  waiver UI yet (documented limitation).
- A failed check after an agent success claim raises an advisory `claim_vs_verification`
  flag; the human decides what the contradiction means.
- Acceptance re-runs the verification guards, so a later failure or blocking flag prevents
  acceptance.

---

## 12. Contradiction detection

Implemented heuristics (`src/domain/contradiction.ts`) plus exact checks:

- **scope exceeded** — reported actions outside the grant (blocking);
- **unauthorized implementation** — no active implementation grant (blocking);
- **simulated assertion** — simulated run supporting a claim (blocking);
- **constraint tension** — token-overlap similarity between an implementation claim and
  active constraints (advisory);
- **duplicate failed approach** — similarity with recorded failed approaches (advisory);
- **claim vs verification** — failed check after a success claim (advisory);
- **conflicting findings** — a finding explicitly recorded against another (advisory);
- **manual** — human-raised blocking/advisory concerns.

They are intentionally prompts for human judgment, not verdicts. Duplicate open flags for
the same source are suppressed. Blocking flags gate transitions until a human acknowledges,
resolves or dismisses them with a note (a note is mandatory for blocking flags).

---

## 13. Audit

`ActivityEvent` records actor type/id, action, summary, entity, before/after and metadata,
optionally scoped to an issue. It is written in the same transaction as the change. The
database rejects updates/deletes. `AuditService` exposes only reads, distinct actions and
counts. `IssueTransition` adds state-specific detail: from/to, reason, guard results and
linked authorization.

The UI has a project-wide activity view with filters, and each issue has its own timeline
with before/after payloads. This answers: what changed, why, who proposed/authorized/
implemented it, what evidence existed, how it was verified and whether it was tried before.

Global agent registry changes (enable/disable/register) have no project id, so they are not
in a project activity trail. They are recorded separately with actor and reason in
`agent_registry_events`, which is append-only and visible on the Agents page.

---

## 14. UI architecture

- Server components render all pages from services; no client store, no optimistic state.
- Mutations are Next.js server actions with a shared `runFormAction` helper: it executes,
  revalidates and redirects with a notice or an error message. Redirects are raised outside
  the try/catch so they are never swallowed.
- The issue page is the command surface: workflow actions with blockers, authorization,
  runs and stored packages, findings, implementation claims, verification, decisions,
  failures, artifacts, flags, human tasks, transition history and audit.
- Components are presentational and modular by concern (`overview-cards`,
  `evidence-cards`, `governance-cards`, `side-rail`).
- Design language is a dense control room (dark, monospace metadata, status tones), not a
  chat window.

There are no fake controls. A button exists only when the service behind it exists and the
workflow/authorization rules are enforced server-side. Blocked transitions are rendered
disabled with their reasons.

---

## 15. Decision record

### D1 — Next.js App Router + React + TypeScript

One local process, server-rendered pages, server actions for mutations, excellent local dev,
strong typing. Rejected: separate SPA + API (more moving parts), desktop shell (heavier
local packaging), plain Express + templates (weaker component model).

### D2 — SQLite via `node:sqlite`

Real durable local state with no external infrastructure and no native build. Rejected:
PostgreSQL (ops burden for a single local user), JSON files (no transactions/integrity),
an embedded ORM database (driver risk). Consequence: single-writer posture; a future hosted
deployment would need a driver adapter and concurrency review.

### D3 — No ORM; SQL in services + explicit mappers

Transparent schema evolution, visible queries, low dependency surface. Consequence: more
SQL to maintain; mappers must stay in sync with migrations.

### D4 — Versioned migrations embedded in code

No runtime file dependency, no external migration tool, same path in tests and scripts.
Consequence: forward-only; destructive migrations need explicit data handling.

### D5 — Issue is the single unit of work

Avoids parallel state machines for “issue” and “task”. `issueKind` carries the distinction.
Consequence: some project-specific workflows need new fields/knowledge kinds, not new
lifecycle tables.

### D6 — Every workflow transition is human-only

Prevents agents from self-authorizing, self-verifying or self-accepting. Consequence:
automation must propose, not advance; future automation needs a bounded, auditable policy
with explicit human delegation.

### D7 — State does not imply authorization

A state like `AUTHORIZED` is the result of a human act, but a run still needs a grant whose
actions cover it. Consequence: two records to keep aligned (state plus grant); the guards
and run preparation enforce both.

### D8 — Implementation requires an accepted decision linked to the issue

Prevents “just fix it” from skipping the decision. Consequence: small tasks still need a
decision; that is intentional for traceability. A future fast-path policy could be added as
a decision type, not by weakening the guard.

### D9 — Separate observation and interpretation

Preserves the human's exact words and makes AI interpretation correctable. Consequence:
conversion requires a confirmed interpretation or an explicit human statement.

### D10 — Append-only audit and verification

History cannot be quietly rewritten; trust comes from evidence and sequence. Consequence:
mistakes are corrected by new records; storage grows monotonically (no retention policy yet).

**Evidence ordering contract.** `ServiceContext.now()` returns a strictly increasing
timestamp per process, even if the injected clock has millisecond resolution or stands
still. Every record written by a service therefore has a distinct time, and “after” means
strictly after: a verification or run completed at the same nominal millisecond as a later
implementation cannot be mistaken for fresh evidence. Queries that resolve “latest” also
break ties by insertion order (`rowid`). This is an MVP contract for one local writer; a
multi-writer deployment needs a database sequence instead.

### D11 — Agents are global; work is project-scoped

A worker registry is configuration; runs, permissions and knowledge are per project.
Consequence: registry changes are audited globally, not in a project's activity trail.

### D12 — Manual and simulated providers only

Correct orchestration before a zoo of providers; no vendor coupling, no paid service, no
credentials. Consequence: “dispatch” is a state marker, not an execution; real work happens
outside Foreman in the manual flow.

### D13 — Server actions, no client state

Least front-end complexity, all rules enforced server-side, progressive enhancement.
Consequence: no optimistic interactions or real-time updates; pages reload on mutation.

### D14 — Single operator, no authentication in the MVP

Keeps the first pass focused on domain correctness; local-only. Consequence: must not be
exposed to a network; multi-user auth is a prerequisite for any hosted version.

### D15 — Contradiction detection is heuristic and human-judged

Ship useful prompts without pretending to solve semantic conflict detection. Consequence:
false positives/negatives exist; blocking flags always require a human note.

---

## 16. Consequences and risks

- **Trust in reported changes is limited.** Without repository integration, Foreman cannot
  prove a file changed. Verification must cite evidence, and the human remains the backstop.
- **No execution isolation.** Foreman does not run agents, so it cannot enforce scoped
  capabilities at the OS level. The authorization record constrains what the human/worker is
  instructed to do and flags what they report; it is not a sandbox.
- **Heuristics can be noisy.** Constraint/failed-approach similarity is token overlap; it is
  advisory by design.
- **Single-writer SQLite.** Fine for one operator; not a multi-tenant service.
- **No pagination/retention.** Large histories will need paging and archival.
- **Global registry is not project-owned.** It has an append-only history, but no per-project
  ownership or approval model yet.
- **Human bottleneck is intentional.** Every advance requires a human. The next milestone
  should reduce toil (notifications, review queues), not remove authority.

---

## 17. Testing strategy

Tests call the real services over in-memory SQLite (with a controllable clock where expiry
matters). They assert domain outcomes, not implementation details:

- illegal transitions cannot be forced; guards produce specific blockers;
- investigation authorization cannot be used for implementation;
- an implementation grant requires an accepted decision;
- reported scope violations raise blocking flags;
- raw observation text cannot be changed (database trigger);
- agents cannot claim human/verified provenance;
- cross-project ids are rejected;
- passing verification requires evidence; simulated runs are rejected; human verification
  is separate;
- audit rows cannot be updated/deleted;
- context packages include constraints, decisions, failures and exclude superseded items;
- dashboard attention reflects states and flags;
- migrations apply once and report the schema version.

---

## 18. Future integration points

1. **Execution worker + one real provider.** Claim prepared runs from a queue, execute in an
   isolated workspace with brokered, per-run capabilities, stream logs, record evidence.
   Keep the same authorization and verification model.
2. **Repository integration.** Capture real diffs, commits and command output; make
   verification cite them; detect changes outside the authorized scope automatically.
3. **Authentication and per-user isolation.** Required before any shared or hosted use.
4. **Notification and review queues.** Email/Slack for human attention; no reduction in
   human authority.
5. **Retrieval and context ranking.** Replace naive limits with relevance selection while
   preserving provenance labels and exclusions.
6. **Audit export/signing and retention.** Tamper-evident archives and configurable retention.
7. **Workflow extensibility.** Project-type-specific states as data, with the same guard
   model; never forked lifecycle code.

Any change to these foundations should be recorded here with the evidence that prompted it.
