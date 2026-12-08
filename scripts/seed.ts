/**
 * Seeds a local demonstration project into the Foreman database.
 *
 * The seed is deliberately idempotent: if the demo project already exists it
 * does nothing. Delete `data/foreman.db` (and its -wal/-shm companions) or set
 * FOREMAN_DB_PATH to a fresh file to reseed.
 *
 * The demo exercises the real services and the real workflow rules. Nothing is
 * inserted behind the services' backs, so every record has its audit events.
 */
import { existsSync } from "node:fs";
import { createForeman, ownerActor, type Foreman } from "../src/services";
import type { Actor, Issue } from "../src/domain/types";

for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
    break;
  }
}

const owner = ownerActor();
const foreman = createForeman();

function log(message: string): void {
  console.log(message);
}

function manualAgentId(instance: Foreman): string {
  const agent = instance.agents.list().find((candidate) => candidate.providerKey === "manual");
  if (!agent) throw new Error("Built-in manual agent was not registered.");
  return agent.id;
}

function structuredObservation(
  instance: Foreman,
  actor: Actor,
  input: {
    projectId: string;
    rawText: string;
    summary: string;
    observedBehavior: string;
    expectedBehavior: string;
    knownExceptions: string;
    requiredInvestigation: string;
  },
): { observationId: string; interpretationId: string } {
  const observation = instance.observations.capture(actor, {
    projectId: input.projectId,
    rawText: input.rawText,
    sourceChannel: "ui",
  });
  const interpretation = instance.observations.interpret(actor, {
    observationId: observation.id,
    summary: input.summary,
    observedBehavior: input.observedBehavior,
    expectedBehavior: input.expectedBehavior,
    knownExceptions: input.knownExceptions,
    requiredInvestigation: input.requiredInvestigation,
    provenance: "human_provided",
  });
  instance.observations.confirmInterpretation(actor, interpretation.id);
  return { observationId: observation.id, interpretationId: interpretation.id };
}

function investigationRun(
  instance: Foreman,
  actor: Actor,
  input: {
    issueId: string;
    authorizationId: string;
    purpose: string;
    claimSummary: string;
    rawResult: string;
    finding: { title: string; statement: string; evidence: string; confidence: "low" | "medium" | "high" };
  },
): string {
  const { run } = instance.runs.prepare(actor, {
    issueId: input.issueId,
    agentId: manualAgentId(instance),
    runKind: "investigation",
    authorizationId: input.authorizationId,
    purpose: input.purpose,
  });
  instance.runs.dispatch(actor, run.id);
  instance.runs.recordResult(actor, run.id, {
    claim: "succeeded",
    claimSummary: input.claimSummary,
    rawResult: input.rawResult,
    reportedActions: ["read_project_data", "read_files", "run_readonly_commands"],
    findings: [
      {
        title: input.finding.title,
        statement: input.finding.statement,
        kind: "root_cause",
        provenance: "agent_discovered",
        confidence: input.finding.confidence,
        evidence: input.finding.evidence,
      },
    ],
  });
  return run.id;
}

function implementationRun(
  instance: Foreman,
  actor: Actor,
  input: {
    issueId: string;
    authorizationId: string;
    purpose: string;
    claimSummary: string;
    rawResult: string;
    changes: string[];
    completed: boolean;
    dispatch: boolean;
  },
): string {
  const { run } = instance.runs.prepare(actor, {
    issueId: input.issueId,
    agentId: manualAgentId(instance),
    runKind: "implementation",
    authorizationId: input.authorizationId,
    purpose: input.purpose,
  });
  // Dispatch is a separate human act: a prepared package can exist while the
  // issue is AUTHORIZED, but work cannot start until it is IMPLEMENTING.
  if (input.dispatch) instance.runs.dispatch(actor, run.id);
  if (!input.completed) return run.id;
  instance.runs.recordResult(actor, run.id, {
    claim: "succeeded",
    claimSummary: input.claimSummary,
    rawResult: input.rawResult,
    reportedActions: ["read_project_data", "read_files", "modify_files"],
    reportedChanges: input.changes,
  });
  instance.runs.addHumanFeedback(
    actor,
    run.id,
    "Package and result checked against the authorization before recording.",
  );
  return run.id;
}

function seedMonsterIssue(instance: Foreman, projectId: string, projectName: string): Issue {
  const captured = structuredObservation(instance, owner, {
    projectId,
    rawText: "Monsters are walking on water.",
    summary:
      "Terrestrial monsters can traverse deep water. Expected behavior: ordinary terrestrial monsters should not traverse deep water unless explicitly granted a traversal capability.",
    observedBehavior: "Terrestrial monsters appear able to traverse water.",
    expectedBehavior: "Ordinary terrestrial monsters should not traverse water.",
    knownExceptions: "Unknown until supplied or investigated.",
    requiredInvestigation:
      "Determine where movement/traversal permissions are enforced and why deep water is treated as walkable.",
  });

  const { issue } = instance.observations.convertToIssue(owner, {
    observationId: captured.observationId,
    interpretationId: captured.interpretationId,
    title: "Terrestrial monsters traverse water",
    issueKind: "defect",
    severity: "high",
    requiresHumanVerification: true,
  });

  // The owner's later clarification becomes explicit project knowledge attached
  // to this issue. It is stored separately from the original observation.
  instance.knowledge.add(owner, {
    projectId,
    issueId: issue.id,
    kind: "known_behavior",
    title: "Water traversal is allowed for this explicit set",
    body:
      "Boats, battleships, mermaids, sharks and squids are allowed to traverse water. This list is exhaustive for the current milestone; anything else is terrestrial by default.",
    provenance: "human_provided",
    sourceType: "issue",
    sourceId: issue.id,
    tags: ["traversal", "water", "exception"],
  });

  instance.knowledge.add(owner, {
    projectId,
    issueId: issue.id,
    kind: "open_question",
    title: "What about amphibians and summoned creatures?",
    body:
      "The owner's exception list does not mention amphibians, flying units or summoned creatures. Do not guess; ask before encoding behavior for them.",
    provenance: "human_provided",
    sourceType: "issue",
    sourceId: issue.id,
    tags: ["traversal", "open-question"],
  });

  instance.issues.transition(owner, { issueId: issue.id, transitionId: "triage" });
  const investigation = instance.authorizations.grant(owner, {
    projectId,
    issueId: issue.id,
    scope: "investigation",
    statement:
      "Investigate where water traversal is permitted. Read-only: do not change files, run side-effecting commands or deploy.",
  });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "start_investigation" });

  investigationRun(instance, owner, {
    issueId: issue.id,
    authorizationId: investigation.id,
    purpose: "Locate the traversal permission source of truth.",
    claimSummary:
      "Deep water is treated as walkable because the movement resolver falls back to the terrain default when no traversal capability is recorded.",
    rawResult: [
      "SUMMARY: Traced monster movement from input to tile occupancy.",
      "CLAIM: succeeded",
      "FINDINGS:",
      "- src/movement/resolver.ts treats an absent traversal capability as “walkable”.",
      "- The water tile rule is only consulted by rendering and the boat controller.",
      "- No test covers a terrestrial creature entering deep water.",
      "ACTIONS TAKEN: read_project_data, read_files, run_readonly_commands",
      "CHANGES: none (investigation only)",
      "EVIDENCE: repository read at HEAD; resolver unit trace.",
    ].join("\n"),
    finding: {
      title: "Movement resolver defaults to walkable when a capability is absent",
      statement:
        "Water traversal is not denied by the movement resolver. It is denied only by rendering and by the boat controller, so a terrestrial monster with no traversal capability still enters deep water. The fix belongs in the movement/permission layer, not in rendering.",
      evidence: "src/movement/resolver.ts:88-134; no negative test for terrestrial monsters on water.",
      confidence: "high",
    },
  });

  instance.issues.transition(owner, { issueId: issue.id, transitionId: "findings_ready" });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "send_for_decision" });

  instance.failures.record(owner, {
    projectId,
    issueId: issue.id,
    title: "Hide the monster sprite when it overlaps a water tile",
    approach:
      "Patch the renderer to skip drawing a terrestrial monster while it stands on deep water.",
    whyFailed:
      "It hides the symptom from one camera angle only. Traversal still succeeds for physics, saves and AI, and the monster reappears when the camera moves. It also violates the constraint that traversal is enforced in the movement layer.",
    evidence: "QA replay: monster remained in the water tile after the renderer skip.",
    provenance: "human_provided",
  });

  const decision = instance.decisions.propose(owner, {
    projectId,
    issueId: issue.id,
    title: "Gate water traversal on an explicit capability",
    context:
      "Investigation found that the movement resolver treats an absent traversal capability as walkable. Rendering already special-cases water, which is why the defect looks visual but is behavioral.",
    decision:
      "Require an explicit water-traversal capability in the movement resolver. Grant it only to boats, battleships, mermaids, sharks and squids. Terrestrial creatures without the capability are denied entry to deep water. Do not change rendering behavior.",
    rationale:
      "One enforcement point matches the architecture constraint and the owner's exhaustive exception list. Rendering should reflect movement, not decide it.",
    options: [
      { label: "Explicit capability flag per creature archetype" },
      { label: "Terrain registry consulted by the resolver" },
      { label: "Renderer-only suppression (rejected as a failed approach)" },
    ],
    provenance: "human_provided",
  });
  instance.decisions.accept(owner, decision.id, "Approved: enforce in movement, keep the exception list exact.");

  const implementation = instance.authorizations.grant(owner, {
    projectId,
    issueId: issue.id,
    scope: "implementation",
    statement:
      "Implement the accepted decision in the movement/permission layer only. No rendering changes, no deployment and no credential use.",
    decisionId: decision.id,
    excludedActions: ["deploy", "use_credentials", "network_write"],
  });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "authorize_implementation" });

  implementationRun(instance, owner, {
    issueId: issue.id,
    authorizationId: implementation.id,
    purpose: "Implement the accepted capability gate in the movement resolver.",
    claimSummary: "Placeholder: the package is prepared; no result has been recorded.",
    rawResult: "",
    changes: [],
    completed: false,
    dispatch: false,
  });

  instance.artifacts.attach(owner, {
    projectId,
    issueId: issue.id,
    name: "Traversal rules reference",
    kind: "file_reference",
    reference: "docs/traversal-spec.md#4.2",
    description:
      "Authoritative traversal rules supplied with the project. Reference only; not verification.",
  });

  instance.humanTasks.create(owner, {
    projectId,
    issueId: issue.id,
    title: "Confirm the canonical water-traversal exception list with design",
    detail:
      "The owner's list is exhaustive for now. Design must confirm whether amphibians or summoned creatures are intended exceptions before they are encoded.",
  });

  log(
    `  • ${projectName}: “${issue.title}” → AUTHORIZED with a prepared implementation package; dispatch waits for “Begin implementation”.`,
  );
  return issue;
}

function seedInventoryIssue(instance: Foreman, projectId: string, projectName: string): Issue {
  const captured = structuredObservation(instance, owner, {
    projectId,
    rawText: "The inventory window sometimes loses items after reconnecting.",
    summary:
      "Some items disappear from the inventory display after a reconnect. The expected behavior is that reconnecting preserves the inventory, and the missing-item condition has not yet been reproduced deterministically.",
    observedBehavior:
      "Items occasionally disappear from the inventory window after the client reconnects.",
    expectedBehavior: "Reconnecting must preserve the full inventory.",
    knownExceptions: "Unknown; no reliable reproduction steps yet.",
    requiredInvestigation:
      "Determine whether the loss is display-only, a merge order defect, or server-side data loss.",
  });

  const { issue } = instance.observations.convertToIssue(owner, {
    observationId: captured.observationId,
    interpretationId: captured.interpretationId,
    title: "Inventory loses items after reconnect",
    issueKind: "defect",
    severity: "critical",
    requiresHumanVerification: true,
  });

  instance.issues.transition(owner, { issueId: issue.id, transitionId: "triage" });
  const investigation = instance.authorizations.grant(owner, {
    projectId,
    issueId: issue.id,
    scope: "investigation",
    statement: "Investigate the reconnect path read-only. Do not patch it in this stage.",
  });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "start_investigation" });

  investigationRun(instance, owner, {
    issueId: issue.id,
    authorizationId: investigation.id,
    purpose: "Trace inventory restore across a reconnect.",
    claimSummary:
      "The reconnect handler replaces the client inventory with the server snapshot before pending local moves are merged, so pending deltas can be dropped.",
    rawResult: [
      "SUMMARY: Reproduced by delaying the reconnect ack and moving an item meanwhile.",
      "CLAIM: succeeded",
      "FINDINGS:",
      "- src/inventory/reconnect.ts applies the server snapshot before the pending-delta queue.",
      "- The lost item is still present in server state; this is a client merge defect.",
      "- No regression test covers a reconnect with pending moves.",
      "ACTIONS TAKEN: read_project_data, read_files, run_readonly_commands",
      "CHANGES: none",
    ].join("\n"),
    finding: {
      title: "Reconnect replaces local inventory before merging pending deltas",
      statement:
        "The reconnect handler applies the authoritative server snapshot, then replays only the queue it has already rebuilt. Pending local moves recorded before the snapshot can be discarded, so the UI omits items the server still holds.",
      evidence: "Reproduced with an artificial 2s reconnect delay and a moved item; server log retains the item.",
      confidence: "medium",
    },
  });

  instance.issues.transition(owner, { issueId: issue.id, transitionId: "findings_ready" });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "send_for_decision" });

  const decision = instance.decisions.propose(owner, {
    projectId,
    issueId: issue.id,
    title: "Merge pending inventory deltas after the authoritative snapshot",
    context:
      "The loss is a client merge-order defect. Server state is authoritative and already correct.",
    decision:
      "After reconnect, apply the server snapshot first, then replay queued local deltas that are newer than the snapshot. Do not change server inventory storage.",
    rationale:
      "Keeps the server authoritative while preserving in-flight local intent. Server storage is not implicated.",
    options: [
      { label: "Snapshot then replay pending deltas" },
      { label: "Client becomes authoritative on reconnect (rejected)" },
    ],
    provenance: "human_provided",
  });
  instance.decisions.accept(owner, decision.id, "Approved with the server remaining authoritative.");

  const implementation = instance.authorizations.grant(owner, {
    projectId,
    issueId: issue.id,
    scope: "implementation",
    statement:
      "Implement the merge-order fix in the reconnect handler only. No server storage changes.",
    decisionId: decision.id,
    excludedActions: ["deploy", "use_credentials", "network_write"],
  });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "authorize_implementation" });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "begin_implementation" });

  const runId = implementationRun(instance, owner, {
    issueId: issue.id,
    authorizationId: implementation.id,
    purpose: "Fix reconnect merge order and add a regression test.",
    claimSummary:
      "Reordered the reconnect handler so the snapshot is applied before pending deltas, and added a regression test for a move made during reconnect.",
    rawResult: [
      "SUMMARY: Changed reconnect ordering and added a regression test.",
      "CLAIM: succeeded",
      "ACTIONS TAKEN: read_project_data, read_files, modify_files",
      "CHANGES: src/inventory/reconnect.ts, src/inventory/reconnect.test.ts",
      "EVIDENCE: new test fails before and passes after; existing inventory suite green.",
    ].join("\n"),
    changes: ["src/inventory/reconnect.ts", "src/inventory/reconnect.test.ts"],
    completed: true,
    dispatch: true,
  });

  instance.implementations.record(owner, {
    issueId: issue.id,
    agentRunId: runId,
    summary: "Reconnect now merges pending deltas after the authoritative snapshot",
    details:
      "The snapshot is still authoritative. Only deltas newer than the snapshot are replayed, and the regression test covers a move made during reconnect.",
    changedScope: ["src/inventory/reconnect.ts", "src/inventory/reconnect.test.ts"],
    claimStatus: "claimed_complete",
    evidence: "Agent-reported test output. Not independently verified yet.",
  });
  instance.issues.transition(owner, { issueId: issue.id, transitionId: "claim_complete" });

  // Automated evidence exists, but human verification is still required. This is
  // intentionally left pending so the command center shows the distinction.
  instance.verifications.record(owner, {
    issueId: issue.id,
    kind: "automated_test",
    method: "npx vitest run src/inventory/reconnect.test.ts",
    result: "passed",
    performedByType: "tool",
    evidence:
      "Reported: new reconnect test failed before the change and passes after; the existing inventory suite is green. The human owner has not independently re-run it.",
    notes:
      "Automated evidence only. Human verification is still required before this issue can be marked VERIFIED.",
  });

  instance.humanTasks.create(owner, {
    projectId,
    issueId: issue.id,
    title: "Re-run the reconnect regression locally and confirm the merge behavior",
    detail:
      "Do not accept on the agent's report. Reproduce a move during reconnect, confirm the item persists, then record a human verification.",
  });

  log(`  • ${projectName}: “${issue.title}” → AWAITING_VERIFICATION with an automated pass and human verification still required.`);
  return issue;
}

function main(): void {
  const existing = foreman.projects.getBySlug("tidefall");
  if (existing) {
    log(`Demo project “${existing.name}” already exists (${existing.id}). Nothing to do.`);
    log("Delete data/foreman.db (and its -wal/-shm files) to reseed from scratch.");
    return;
  }

  const project = foreman.projects.create(owner, {
    name: "Tidefall",
    mission:
      "Ship a trustworthy open-world sailing and exploration game where creatures, ships and terrain obey one consistent traversal model.",
    description:
      "Local demonstration project for Foreman. It is fictional: no game code exists in this repository. The records show how observations, investigation, decisions, authorization, implementation claims and verification are kept distinct.",
    projectType: "software",
    repoReference: "local://tidefall-demo",
  });

  foreman.projects.addConstraint(owner, {
    projectId: project.id,
    statement:
      "Terrestrial creatures must never traverse deep water unless an explicit water-traversal capability is recorded for them.",
    rationale:
      "World consistency is the product's core promise. Exceptions must be explicit and reviewable, never emergent.",
    category: "non_negotiable",
  });
  foreman.projects.addConstraint(owner, {
    projectId: project.id,
    statement:
      "Traversal permissions must be enforced in the movement/permission layer, not in rendering code.",
    rationale:
      "Rendering is a view. Enforcing rules there creates divergent behavior between physics, saves and AI.",
    category: "architecture",
  });
  foreman.projects.addConstraint(owner, {
    projectId: project.id,
    statement:
      "No deployment, external service or credential use is authorized by ordinary implementation work.",
    rationale: "Least privilege for delegated agents; deployment is a separate human decision.",
    category: "security",
  });

  foreman.knowledge.add(owner, {
    projectId: project.id,
    kind: "reference",
    title: "Traversal spec §4.2 — water and capability rules",
    body:
      "The movement layer owns traversal. Creatures, ships and mounts declare capabilities; deep water requires the water capability. Rendering may only reflect the resolved state.",
    provenance: "human_provided",
    sourceType: "human",
    tags: ["authoritative-reference", "traversal"],
  });
  foreman.knowledge.add(owner, {
    projectId: project.id,
    kind: "goal",
    title: "Milestone: traversal consistency",
    body:
      "Every water/land traversal path agrees across physics, save/load and AI. Explicit exception lists only; no emergent exceptions.",
    provenance: "human_provided",
    sourceType: "human",
    tags: ["milestone"],
  });

  log("Seeding demo project “Tidefall”…");
  const monsterIssue = seedMonsterIssue(foreman, project.id, project.name);
  seedInventoryIssue(foreman, project.id, project.name);

  // A third issue stays at intake to demonstrate that capture is cheap and
  // triage is a separate human act.
  const observation = foreman.observations.capture(owner, {
    projectId: project.id,
    rawText: "The fishing minigame sometimes awards the wrong fish when two players finish at once.",
    sourceChannel: "ui",
  });
  foreman.observations.interpret(owner, {
    observationId: observation.id,
    summary:
      "Awarding the wrong fish when two players finish the fishing minigame at nearly the same time. Expected behavior: each player receives the fish they caught. Unknown whether this is a race in awarding or in display.",
    observedBehavior: "Two simultaneous finishes can award the wrong fish.",
    expectedBehavior: "Each player receives the fish they caught.",
    knownExceptions: "None supplied.",
    requiredInvestigation: "Determine whether the award is mishandled by shared state or by a display mismatch.",
    provenance: "human_provided",
  });
  log("  • Tidefall: a third observation is awaiting interpretation confirmation and triage.");

  log("");
  log("Seed complete.");
  log(`Project id: ${project.id}`);
  log(`Primary issue: ${monsterIssue.id}`);
  log("Open http://localhost:3000 to see the command center.");
  log("The first issue is at AUTHORIZED with a prepared (not dispatched) implementation package.");
  log("The second is at AWAITING_VERIFICATION with automated evidence but no human verification.");
}

try {
  main();
} catch (error) {
  console.error("Seed failed:", error);
  process.exitCode = 1;
} finally {
  foreman.close();
}
