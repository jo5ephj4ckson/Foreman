# Foreman — First Implementation Plan

Status: initial plan, written before implementation (2026-12-08).

## Goal of this pass

Deliver a locally runnable foundation for Foreman that is correct in its domain model,
authorization boundaries, provenance and audit trail. Visual polish is explicitly last.

## What exists in the repository before starting

- `README.md` (one line) and git metadata only. No application code, no dependencies,
  no configuration. The repository is empty for the purposes of this build.

## Stack decision

| Concern | Choice | Why |
| --- | --- | --- |
| Language | TypeScript (strict) | Strong typing of states, provenance and scopes; catches rule mistakes. |
| App framework | Next.js (App Router) + React | Mature, server-rendered UI, server actions for mutations, easy local dev, one process. |
| Persistence | SQLite via Node's built-in `node:sqlite` | Real durable local storage, zero external infrastructure, no native build step. |
| Migrations | Versioned SQL migrations in code + `schema_migrations` table | Schema evolution from day one, no filesystem dependency at runtime. |
| Styling | Hand-written CSS | No build-tool risk, dense "command center" aesthetic is easy to control. |
| Tests | Vitest against an in-memory SQLite database through the real services | Domain rules are tested through the same code path the UI uses. |
| Agent execution | Manual/mock adapters behind a provider interface | Correct orchestration first; no vendor coupling, no paid services. |

Rejected alternatives:
- PostgreSQL + worker/queue infrastructure: unnecessary for a local MVP, adds ops burden.
- An ORM: the schema is small and explicit SQL keeps the migration and query story transparent.
- Tailwind/UI kit: build risk and churn for no domain value; polish is the lowest priority.
- One "chat" UI: explicitly contrary to the mission (Foreman is a control surface, not a chatbot).

## Domain model (entities)

`Project`, `ProjectConstraint`, `KnowledgeEntry`, `Observation` + `ObservationInterpretation`,
`Issue`, `IssueTransition`, `Decision`, `Authorization`, `Agent`, `TaskPackage`, `AgentRun`,
`Finding`, `Implementation`, `Verification`, `FailedApproach`, `ContradictionFlag`,
`HumanTask`, `Artifact`, `ActivityEvent`.

Key modeling decisions:
1. **The original human wording is immutable.** `Observation.rawText` is write-once and
   protected by a database trigger. Interpretations are separate rows with their own
   provenance and author; corrections are new rows that supersede older ones.
2. **Issue is the single unit of work** (conceptually "issue/task"). `issueKind`
   distinguishes a defect from a task, investigation or change request. This avoids two
   parallel state machines for the same lifecycle.
3. **Constraints are first-class**, not just knowledge entries: they are human-only,
   never created by agents, and are checked for tension when proposals are recorded.
4. **Agent claims are data, never truth.** `AgentRun.agentClaim` and `Verification` are
   separate tables with separate authors. No code path converts a claim into a passed check.
5. **Authorization is an explicit record**, not a boolean: scope, permitted actions,
   grantor, decision link, expiry and revocation are all stored.
6. **Task packages are immutable snapshots** of exactly what an agent was given.
7. **The audit trail is append-only**, enforced by triggers as well as by having no
   update/delete API.

## Workflow

A declarative transition table maps `from → to` with permitted actor types and named
guards. Guards are pure functions over a loaded workflow snapshot (findings, decisions,
authorizations, verifications, contradiction flags). Transitions are recorded in
`issue_transitions` and mirrored into the activity log. The machine is intentionally
data-driven so it can evolve without rewriting services or UI.

States: `CAPTURED`, `NEEDS_INVESTIGATION`, `INVESTIGATING`, `FINDINGS_READY`,
`AWAITING_DECISION`, `AUTHORIZED`, `IMPLEMENTING`, `AWAITING_VERIFICATION`, `VERIFIED`,
`ACCEPTED`, plus `BLOCKED`, `FAILED`, `REJECTED`, `CANCELLED`, `REOPENED`.

Cross-cutting rules:
- Human-only transitions: triage, authorize, accept, reject, cancel, reopen, waive.
- Entering `INVESTIGATING` requires an active investigation authorization.
- Entering `AUTHORIZED` requires an accepted decision and an active implementation authorization.
- Entering `IMPLEMENTING` requires that authorization and no open blocking contradiction flags.
- Entering `AWAITING_VERIFICATION` requires at least one recorded implementation claim.
- Entering `VERIFIED` requires a passing verification, human verification when the issue
  requires it, and no blocking flags. An agent's success claim cannot satisfy this.
- `ACCEPTED` is human-only and requires the verification precondition.

## Agent abstraction

- `AgentProvider` interface with `prepare()` (build instructions + focused context) and
  optional `execute()`.
- `manual` provider: Foreman generates the exact package; a human runs it in any tool and
  records the raw result, structured claim and reported actions.
- `mock` provider: deterministic `simulated` results for tests/demo of the loop; labelled
  as simulated everywhere and excluded from any implication of real verification.
- `Agent` rows carry role/provider/capabilities. No vendor SDK is imported anywhere in the
  core domain.

## Authorization boundary

- Scope + allowed actions per authorization; scope defaults are least-privilege.
- A run cannot be prepared without an active authorization whose scope matches the run kind.
- Reported actions outside the granted set produce a **blocking** contradiction flag and
  are stored verbatim; the run is not rejected silently.
- Deploy / credentials / network-write are never in default scopes.

## UI surface

Dashboard (attention queue, active agents, blocked, awaiting authorization/verification,
recent failures/completions), Projects + project detail, Observations capture/interpretation,
Issues list + issue command surface (transitions, authorizations, runs, findings,
implementations, verifications, decisions, flags, audit), Knowledge, Agents, Decisions,
Verification queue, Activity. Only implemented actions are rendered as controls.

## Implementation order

1. Plan + scaffolding + dependencies.
2. Domain types, errors, state definitions, authorization policy, provenance rules.
3. Persistence: database wrapper, migrations, mappers.
4. Services: projects/constraints, observations, issues/workflow, knowledge, decisions,
   authorizations, agents, task packages/runs, findings/implementations, verifications,
   failed approaches, contradiction detection, activity, dashboard.
5. Tests for the rules (authorization, transitions, original input, provenance, isolation,
   verification, audit, context packaging, contradiction flags).
6. UI and server actions.
7. Seed/demo script, README, architecture and decision docs, limitations.
8. Verification: typecheck, test suite, production build, local dev server.

## Explicit non-goals for this pass

- No real model/agent provider integration, no autonomous execution, no background queue.
- No authentication/multi-user tenancy, no deployment, no external services, no secrets.
- No file/repository mutation by Foreman itself; agents are external and reported on.
- No real-time streaming; pages are server-rendered on request.
