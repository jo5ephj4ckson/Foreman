# Foreman

**A human-owned orchestration layer above coding agents and other AI workers.**

Foreman is not a chatbot and does not compete with foundation models. It is a local
project command center that keeps intent, constraints, authorization, delegated work,
claims, verification and human acceptance separate — and records all of it durably.

> An agent saying “done” is a claim. It is not verification, and it is not acceptance.

---

## The problem

AI-assisted work loses context between tasks, agents and sessions. Agents misunderstand
intent, solve adjacent problems, repeat failed approaches, contradict decisions, touch
things that were meant to stay untouched, and claim success without evidence. The next
agent starts from a chat transcript, or from nothing.

Foreman keeps the supervisory state outside any conversation: a persistent project memory
with provenance, an explicit workflow, scoped authorization, focused context handoffs,
append-only history, and a verification gate that an agent cannot satisfy by assertion.

The authority hierarchy is fixed:

```
HUMAN PROJECT OWNER   → owns intent, constraints, authorization, acceptance
        ↓
      FOREMAN         → enforces process, memory, provenance, audit
        ↓
  SPECIALIZED AGENTS  → perform delegated work, return claims and findings
        ↓
       WORK
        ↓
   VERIFICATION       → independent evidence, recorded separately
        ↓
 HUMAN ACCEPT/REJECT  → the only completion signal
```

---

## What actually works in this MVP

- Create a project with a mission and human-only, first-class constraints.
- Capture an observation **verbatim**. The database rejects updates to the original text.
- Store a structured interpretation separately, with its own provenance and author;
  confirm, reject or supersede it without touching the human's words.
- Convert an observation into a structured issue only after the interpretation is
  confirmed (or with an explicit human-authored statement).
- Run the explicit workflow: captured → needs investigation → investigating → findings
  ready → awaiting decision → authorized → implementing → awaiting verification →
  verified → accepted, plus blocked, failed, rejected, cancelled and reopened.
- Grant **scoped, revocable** authorization: investigation, research, implementation,
  verification, review. Investigation never permits changes.
- Register abstract agents (manual and simulated providers ship; no vendor SDK).
- Prepare a focused context package and store the exact package before dispatch.
- Dispatch a run, record the agent's raw result, structured claim and reported actions;
  actions outside the grant raise a **blocking** contradiction flag.
- Record findings, implementation claims, verifications, failed approaches, decisions,
  artifacts, contradiction flags and human-only tasks.
- Accept, reject, reopen, block, unblock, fail and cancel through human-only transitions.
- Read an append-only audit trail for every project and issue.
- See a command-center dashboard of what needs human authority.

**101 automated tests** exercise the rules through the same services the UI uses.

---

## Quick start

Requirements: **Node.js 24+** (Foreman uses the built-in `node:sqlite` module), npm, and a
local filesystem. No Docker, database server, API key, account or network service is used.

```bash
npm install
npm run db:migrate
npm run db:seed        # optional: demo project “Tidefall”
npm run dev
```

Open <http://localhost:3000>. The database file is created at `data/foreman.db` (ignored by
git). The seed is idempotent: if `Tidefall` exists it does nothing.

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server on port 3000 |
| `npm run build` | Production build |
| `npm start` | Production server on port 3000 |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest (in-memory SQLite; no data is touched) |
| `npm run db:migrate` | Apply pending schema migrations |
| `npm run db:seed` | Seed the demo project (idempotent) |

Environment variables (both optional):

| Variable | Default | Purpose |
| --- | --- | --- |
| `FOREMAN_DB_PATH` | `./data/foreman.db` | SQLite file path; `:memory:` is supported for tests |
| `FOREMAN_OWNER_NAME` | `Project Owner` | Display name of the single local human operator |

The `db:migrate` and `db:seed` scripts load `.env.local` (then `.env`) so they use the
same database path and owner name as the Next.js app.

There is no authentication in this MVP. All human actions resolve to that one owner
identity. See [Security and limitations](#security-and-limitations).

---

## The loop, end to end

1. **Capture** — the owner types: “Monsters are walking on water.” Foreman stores the exact
   text and shows it as the original human wording.
2. **Interpret** — a structured reading is stored beside it: observed behavior, expected
   behavior, known exceptions (explicitly “unknown”), required investigation. It is marked
   *human provided* or *agent inferred*; the original is never rewritten.
3. **Confirm and convert** — only a confirmed interpretation (or an explicit human problem
   statement) becomes an issue. The issue links back to the observation forever.
4. **Triage** — the issue moves to *Needs investigation*. A human grants an investigation
   authorization with read-only actions. That grant does **not** authorize a fix.
5. **Delegate** — Foreman builds a focused package (mission, constraints, the original
   report, relevant knowledge, findings, failed approaches, accepted decisions, exact
   scope) and snapshots it before dispatch.
6. **Record the result** — the agent's raw answer, claim, reported actions and reported
   changes are stored. Success is a claim. Out-of-scope actions become blocking flags.
7. **Decide** — findings go to the owner. A decision is proposed, then explicitly accepted
   or rejected by a human. Acceptance writes a human-provided knowledge entry.
8. **Authorize implementation** — a second, separate grant tied to the accepted decision.
   Implementation scope is the only scope that can include `modify_files`.
9. **Verify** — implementation claims and verification are different records. Passing
   verification requires evidence. Human verification is required by default and cannot be
   satisfied by an agent claim or a simulated run.
10. **Accept or reject** — acceptance is human-only and guarded by verification. Rejection
    and reopening preserve the history.

The demo seed leaves one issue at *Authorized* with a **prepared** implementation package
(dispatch waits for “Begin implementation”), and another at *Awaiting verification* with an
automated pass but no human verification, so the dashboard shows real distinctions rather
than a finished happy path.

---

## Architecture at a glance

```
Browser
  │  server-rendered pages + progressively enhanced forms
  ▼
Next.js App Router (server components, server actions)
  │  no client-side business rules
  ▼
Services (src/services)  ──  composition root: createForeman() / getForeman()
  │  authorization, workflow, provenance, context packaging, audit
  ▼
Domain rules (src/domain)  ──  pure types, guards, transition table, policy
  ▼
Persistence (src/db)  ──  node:sqlite, versioned SQL migrations, mappers
  │
  └── data/foreman.db      (single local file; WAL mode)

Agent providers (src/agents/providers.ts)
  ├── manual  → instructions are executed outside Foreman by a human
  └── mock    → simulated test double, always labelled, never evidence
```

The core does not import a model vendor SDK. Adding a real provider is a new implementation
of the `AgentProvider` interface plus a registry entry; authorization, task packages,
claims, verification and audit stay unchanged.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data model, workflow table,
authorization enforcement points and the decision record. The pre-build plan is preserved in
[docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).

---

## Data model

| Entity | Role |
| --- | --- |
| `Project` | Mission, type, status, optional repository reference. |
| `ProjectConstraint` | Human-only non-negotiable rules; superseded/retired versions remain in history. |
| `KnowledgeEntry` | Structured project memory: mission, goals, references, known/expected behavior, findings, decisions, failed approaches, verification results, pending/completed work. Has kind, provenance, source, tags and status. |
| `Observation` | Verbatim human report. `raw_text` is immutable (database trigger). |
| `ObservationInterpretation` | Structured reading of an observation, with author, provenance, assumptions, status and supersession chain. |
| `Issue` | The single unit of work (defect, investigation, change request, task, decision request, risk) with an explicit state. |
| `IssueTransition` | Append-only state changes with actor, reason, guards and linked authorization. |
| `Decision` | Proposed → accepted/rejected/superseded, with context, options, rationale and provenance. |
| `Authorization` | Scope, permitted/excluded actions, grantor, decision link, expiry, revocation. |
| `Agent` | Global worker registry entry: role, provider key, capabilities, trust level, enabled. |
| `AgentRun` | A delegated run: exact authorization, provider, simulated flag, claim, raw result, reported actions/changes, tokens/cost, errors, human feedback. |
| `TaskPackage` | Immutable snapshot of the focused context and instructions handed to an agent. |
| `Finding` | Investigation result or open question with provenance, confidence, evidence and optional contradiction link. |
| `Implementation` | What was *claimed* as changed: scope, commit reference, claim status, evidence. Not verification. |
| `Verification` | Independent check: kind, method, performer, result, evidence. Append-only. |
| `FailedApproach` | Approach, why it failed, evidence; injected into future packages. |
| `ContradictionFlag` | Scope violations, claim vs verification, constraint tension, repeated failed approach, conflicting findings, manual concerns. |
| `HumanTask` | Work only a human may perform; appears in the attention queue. |
| `Artifact` | Reference/note/diff/log/report pointer. Small text only; never a secret store. |
| `ActivityEvent` | Append-only audit log with actor, before/after and metadata. |

Immutability is enforced in the schema, not only in services: triggers reject updates and
deletes on `activity_events`, `issue_transitions`, `verifications`, and reject changes to
`observations.raw_text` and to `task_packages`.

---

## Workflow

The transition table lives in [`src/domain/workflow/transitions.ts`](src/domain/workflow/transitions.ts)
and the guards in [`src/domain/workflow/guards.ts`](src/domain/workflow/guards.ts). Services
and UI read the table; they do not hard-code lifecycle logic.

Key rules:

- **Every transition is human-only** in this MVP. Agents cannot advance state.
- `INVESTIGATING` requires an active investigation/research authorization.
- `AUTHORIZED` requires an accepted decision **and** an active implementation authorization.
- `IMPLEMENTING` additionally requires no open blocking flags.
- `AWAITING_VERIFICATION` requires a recorded implementation claim.
- `VERIFIED` requires the latest implementation claim to be complete and a passing
  verification created after it, a
  human verification when required, and no blocking flags.
- `ACCEPTED` is human-only and re-checks the verification guards.
- Refused transitions are written to the audit trail with the exact blockers.

Exceptions are always available: `BLOCKED` with a reason and remembered previous state,
`FAILED`, `REJECTED`, `CANCELLED` (terminal) and `REOPENED`.

---

## Authorization model

An authorization is a record, not a boolean:

- **scope** — investigation, research, implementation, verification, review;
- **permitted actions** — read project data, read files, read-only commands, network read,
  modify files, run commands, run tests, network write, deploy, use credentials;
- **excluded actions**, statement, grantor, grant time, optional expiry, optional decision;
- **revocation** with a reason.

Least-privilege defaults exclude deploy, credentials, network writes and side-effecting
commands. Investigation, research, verification and review scopes can never include file
changes. Implementation scope requires `modify_files` and an accepted decision linked to the
same issue.

Enforcement points:

1. Granting: scope/action compatibility and decision requirement.
2. Preparing a run: active grant, scope matching the run kind, all required actions present.
3. Dispatching: authorization still active; issue state still permits that run kind.
4. Recording a result: reported actions compared with the grant; mismatches raise a
   **blocking** `scope_exceeded` flag instead of being silently accepted.
5. Recording an implementation: no active implementation grant raises a blocking
   `unauthorized_implementation` flag; simulated runs raise a blocking
   `unverified_assertion` flag.

---

## Provenance

Every important assertion carries where it came from:

| Provenance | Meaning |
| --- | --- |
| `human_provided` | The owner said or decided it. |
| `observed` | Directly observed evidence, not inferred. |
| `agent_discovered` | An agent reported something it found; still a claim until checked. |
| `agent_inferred` | A hypothesis or assumption. Never an established fact. |
| `verified` | Evidence-backed; only a passing verification can promote knowledge to this. |
| `unverified` | Recorded but not yet supported. |
| `superseded` | Replaced; kept for history, excluded from current context. |

Agents cannot create `human_provided` or `verified` records. Findings and knowledge cannot
be self-verified. A human can confirm an agent's interpretation, but that is a separate
human act recorded on the interpretation, not a rewrite of the original text.

---

## Context packages (handoffs)

Each run receives targeted context, not the whole project:

- project mission and human constraints;
- the original human observation, quoted verbatim;
- the structured issue and current state;
- accepted decisions relevant to the issue;
- active findings with provenance;
- project-wide failed approaches (so a new agent does not repeat a dead end);
- active knowledge entries, with provenance labels;
- the exact authorization boundary, permitted and forbidden actions;
- a required result format that separates summary, claim, findings, actions, changes,
  evidence and open questions.

The rendered package, item count and token estimate are stored before dispatch. Excluded
material is recorded as notes (for example, superseded knowledge). This is how one agent's
work becomes reusable without copying chat transcripts.

---

## Verification is not a claim

These are separate rows with separate authors:

1. `AgentRun.agentClaim` — what the agent says happened.
2. `Implementation` — what was reported as changed, with claim status.
3. `Verification` — an independent check with evidence; append-only.
4. `Issue.state = VERIFIED` — a human workflow transition that requires 1–3 to line up.
5. `Issue.state = ACCEPTED` — human acceptance, the only completion signal.

Additional safeguards:

- a passing verification requires evidence (method plus what was observed);
- an agent-performed verification must reference a real verification/review run, and
  simulated runs are rejected;
- human verification is required unless a human explicitly waives it through an accepted
  decision (service-level support exists; there is no waiver UI yet);
- an agent verification must cite a verification/review run whose result was actually
  recorded and whose agent claim was `succeeded`; a prepared, dispatched, simulated or
  failed run is not evidence for a pass;
- a linked verification run must have completed after the latest implementation claim, and
  every run link is checked against the verification's project and issue;
- an implementation claim must cite an implementation run with a recorded result, not a
  review or investigation run; a claim citing a non-succeeded run raises an advisory flag;
- a failed check after a success claim raises an advisory `claim_vs_verification` flag;
- marking work VERIFIED (or accepting, rejecting, cancelling or failing it) closes the
  issue's active grants, so reopened work needs a fresh human grant.

---

## Audit trail

`activity_events` is append-only (database triggers reject UPDATE/DELETE). It records actor,
action, human-readable summary, entity, before/after state and metadata for every significant
act, including refusals. `issue_transitions` separately preserves state changes with actor,
reason, guard results and authorization. A service-wide `audit` API is read-only; history is
corrected by appending, never editing.

The UI exposes project-wide activity with filters and per-issue history, including the exact
before/after payloads.

---

## Testing

```bash
npm test
```

- 12 test files, 101 tests.
- Tests run against in-memory SQLite through the real service graph. No mocks of the
  domain, no test-only code paths.
- Coverage focuses on the rules that matter, not getters: authorization boundaries,
  workflow transitions and refused transitions, immutability of original input, provenance,
  project isolation, verification requirements, audit append-only behavior, context package
  contents, contradiction flags, dashboard attention logic and migrations.

| File | Focus |
| --- | --- |
| `tests/workflow.test.ts` | Legal/illegal transitions, guards, reasons, terminal states |
| `tests/authorization.test.ts` | Scope/action defaults, decision requirement, revocation, expiry, run coverage |
| `tests/observations.test.ts` | Verbatim capture, interpretation separation, confirmation, conversion |
| `tests/provenance.test.ts` | Who may claim which provenance, no inference → fact |
| `tests/isolation.test.ts` | Cross-project reads/writes rejected |
| `tests/verification.test.ts` | Claim ≠ verification, evidence requirement, human gate, simulated rejection |
| `tests/audit.test.ts` | Append-only history and refusals |
| `tests/context-package.test.ts` | Focused package content, exclusions, token estimate |
| `tests/dashboard.test.ts` | Attention queue and state grouping |
| `tests/memory.test.ts` | Knowledge supersession, decisions, failed approaches |
| `tests/database.test.ts` | Migrations, schema version, immutability triggers (raw text, task packages) |
| `tests/integrity.test.ts` | Evidence-link validation, stale-run rejection, same-millisecond ordering, partial-claim verification gate, human knowledge authority, stale grants, dispatch gates, finding refutation, registry audit |

---

## Persistence and migrations

- SQLite through Node's built-in `node:sqlite` — no native compilation, no server.
- `data/foreman.db` in WAL mode; transactions use savepoints for nesting.
- Versioned, embedded SQL migrations in [`src/db/migrations.ts`](src/db/migrations.ts) with a
  `schema_migrations` table; migrations run at startup and via `npm run db:migrate`.
- No ORM. Explicit SQL is mapped into typed domain objects in `src/db/mappers.ts`.
- To back up, stop the server and copy `data/foreman.db` (plus `-wal`/`-shm` if present).
- Tests use `:memory:`; the demo seed is the only thing that writes to the local database.

---

## Security and limitations

This is a **single-operator local MVP**. It is designed to make future agent execution
safer, but it does not itself execute, sandbox or control an agent.

Known limitations, stated plainly:

- **No authentication or multi-user access control.** Whoever can open the app is the owner.
  Do not expose it to an untrusted network.
- **No real AI provider integration.** Only a manual provider (a human runs the package
  elsewhere) and a clearly marked simulated provider exist. No model is called.
- **No execution sandbox, filesystem access, shell, repository, cloud or deployment
  integration.** “Files changed” are reported strings; Foreman does not diff a repository or
  prove that a change happened.
- **No background workers, queue, streaming or notifications.** Runs are state records;
  dispatch does not invoke anything. Pages render on request.
- **Contradiction detection is heuristic and partly manual.** Keyword overlap between
  proposals, constraints and failed approaches, plus exact scope checks. Flags are prompts
  for human judgment, not verdicts.
- **No secret scanning.** Users are warned not to paste credentials into observations,
  artifacts or knowledge, but nothing detects them. Artifacts store small text only.
- **Agent registry changes are global configuration.** They have their own append-only
  history with actor and reason, but they are not project-scoped activity events.
- **Interpretation is manual in this MVP.** The schema and service support agent-inferred
  interpretations with explicit provenance, but no AI adapter is wired to the UI.
- **No pagination.** Lists are capped (typically 200–500 rows).
- **No migration rollback.** Forward-only migrations.
- **No real-time collaboration or conflict resolution** beyond SQLite transactions.
- **Human-verification waiver exists in the service layer but has no UI.**
- **UI accessibility and cross-browser behavior have not been audited.**
- **The seed's game project is fictional**; no game code exists here. It demonstrates the
  process, not a game implementation.

Foreman never accepts an agent's output as truth because an agent says so. It also never
pretends that a missing integration exists.

---

## Extension points and next milestone

Designed seams:

- `AgentProvider` (`src/agents/providers.ts`) for real workers; providers can declare
  required capabilities and execution mode.
- Services and repositories isolated behind `createForeman()`, so a queue/worker can reuse
  the same domain rules.
- Declarative workflow table for adding states/transitions without rewriting services.
- `AuditService` for export/signing; `KnowledgeService` for retrieval/ranking.
- SQLite schema with additive migrations for new entities.

**Recommended next milestone:** a real, least-privilege execution path for one provider —
a worker process that claims prepared runs, receives a scoped package, records raw results
and evidence, and is sandboxed with no ambient credentials — plus repository integration so
verification can cite real diffs and command output. Authentication and per-user isolation
should follow immediately after, before any multi-user or network deployment.

---

## Project layout

```
src/
  app/                 Next.js pages (dashboard, projects, issues, knowledge, agents, decisions, verification, activity)
  components/          Server-rendered UI primitives and command-surface cards
  domain/              Types, errors, provenance, authorization policy, workflow table + guards, contradiction heuristics, context package builder
  db/                  SQLite wrapper, migrations, row mappers
  services/            Business rules and persistence composition root
  agents/              Provider adapter interface; manual + simulated providers
  server/              Server actions, form helpers, page loaders
  lib/                 Formatting and query-string helpers
scripts/               migrate.ts, seed.ts
tests/                 Vitest suites and fixtures
docs/                  Architecture decision record and pre-build plan
```

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — architecture, data model, workflow,
  authorization, provenance, decisions and consequences.
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) — the pre-implementation plan,
  preserved as a record.

Foreman is deliberately boring where it matters: explicit records, scoped permission,
separated claims and evidence, and history that cannot be quietly rewritten.
