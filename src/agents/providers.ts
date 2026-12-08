import type { AgentRunKind, AuthorizedAction, AuthorizationScope } from "@/domain/types";

/**
 * Agent provider abstraction.
 *
 * Foreman never imports a vendor SDK in the core. A provider is responsible for
 * turning a workflow run into exact instructions and (optionally) for executing
 * them. The MVP ships a manual provider (a human executes the package in any
 * tool and records the result) and a clearly-labelled simulated provider used
 * by tests and demos of the orchestration loop.
 */

export interface ProviderPrepareInput {
  projectName: string;
  projectMission: string;
  issueTitle: string;
  issueId: string;
  runKind: AgentRunKind;
  scope: AuthorizationScope;
  permittedActions: AuthorizedAction[];
  excludedActions: AuthorizedAction[];
  agentName: string;
  agentRole: string;
  contextText: string;
}

export interface PreparedDispatch {
  instructions: string;
  notes: string[];
}

export interface AgentProvider {
  key: string;
  label: string;
  description: string;
  /** True when Foreman cannot execute the work and a human must run it. */
  executesExternally: boolean;
  /** True when results are simulated and must never be treated as real evidence. */
  simulated: boolean;
  supports(runKind: AgentRunKind): boolean;
  prepare(input: ProviderPrepareInput): PreparedDispatch;
}

function renderInstructions(input: ProviderPrepareInput, simulationNote: string | null): string {
  const forbidden = input.excludedActions.length > 0 ? input.excludedActions.join(", ") : "none declared";
  const lines: string[] = [];

  lines.push(`# Delegated run: ${input.runKind}`);
  lines.push("");
  lines.push(`You are acting as “${input.agentName}” (${input.agentRole}) for the project “${input.projectName}”.`);
  lines.push(`Project mission: ${input.projectMission}`);
  lines.push(`Issue under work: ${input.issueTitle} (${input.issueId})`);
  lines.push("");
  lines.push("## Authorization boundary (hard limits)");
  lines.push(`Scope granted by the human owner: ${input.scope}.`);
  lines.push(`Permitted actions: ${input.permittedActions.join(", ") || "none"}.`);
  lines.push(`Forbidden actions: ${forbidden}.`);
  lines.push(
    "Do not use credentials, files, systems or capabilities outside the permitted actions. If the work cannot be completed within the boundary, stop and report the boundary as the blocker instead of exceeding it.",
  );
  lines.push("");

  if (input.runKind === "investigation" || input.runKind === "research") {
    lines.push("## Investigation rules");
    lines.push("- Do not modify the project. This run does not authorize implementation.");
    lines.push("- Do not present a proposed fix as if it had been implemented.");
    lines.push("- Separate what you directly observed from what you inferred. Label assumptions.");
    lines.push("");
  } else if (input.runKind === "implementation") {
    lines.push("## Implementation rules");
    lines.push("- Implement only the approved solution described by the accepted decision.");
    lines.push("- If you discover that the decision is wrong or the scope is insufficient, stop and report it.");
    lines.push("- Do not declare the work verified. Report what you changed and the evidence you collected.");
    lines.push("");
  } else if (input.runKind === "verification") {
    lines.push("## Verification rules");
    lines.push("- Assume prior claims may be wrong. Reproduce the checks independently.");
    lines.push("- Do not fix anything. Report failures as findings.");
    lines.push("- A passing claim without evidence is not verification.");
    lines.push("");
  } else {
    lines.push("## Review rules");
    lines.push("- Do not modify the project. Report findings, risks and recommendations only.");
    lines.push("");
  }

  lines.push("## Required result format");
  lines.push("1. SUMMARY — what you did, in plain language.");
  lines.push("2. CLAIM — one of: succeeded, partial, failed, unknown.");
  lines.push("3. FINDINGS — each with title, statement, kind (finding/root_cause/risk/assumption/open_question), evidence, and whether it was observed or inferred.");
  lines.push("4. ACTIONS TAKEN — only actions from the permitted list, one per line.");
  lines.push("5. CHANGES — files, components or systems you report as changed (empty for investigation).");
  lines.push("6. EVIDENCE — commands run, outputs, references. Paste real evidence, not summaries of intent.");
  lines.push("7. RISKS AND OPEN QUESTIONS.");
  lines.push("8. PREVIOUSLY FAILED APPROACHES YOU CONSIDERED, and why yours differs (if any).");
  lines.push("");
  lines.push("Your claim will be stored as an agent claim, not as verified work. A human must authorize and accept the outcome.");
  if (simulationNote) {
    lines.push("");
    lines.push(`> ${simulationNote}`);
  }

  lines.push("");
  lines.push("## Context package");
  lines.push(input.contextText);

  return lines.join("\n");
}

export const manualProvider: AgentProvider = {
  key: "manual",
  label: "Manual / human-operated",
  description:
    "Foreman prepares the exact package and instructions. A human runs them in any external tool (or manually), then records the raw result, claim and reported actions. No AI provider is contacted.",
  executesExternally: true,
  simulated: false,
  supports: () => true,
  prepare: (input) => ({
    instructions: renderInstructions(input, null),
    notes: [
      "Execution happens outside Foreman. Copy this package to the tool of your choice, then record the result exactly as returned.",
      "Nothing outside the authorized action list may be used by the external agent.",
    ],
  }),
};

export const mockProvider: AgentProvider = {
  key: "mock",
  label: "Simulated (test double)",
  description:
    "A deterministic stand-in used by automated tests and demos to exercise the orchestration loop. It does not call any model and its results are marked simulated.",
  executesExternally: false,
  simulated: true,
  supports: () => true,
  prepare: (input) => ({
    instructions: renderInstructions(
      input,
      "SIMULATED RUN: results are placeholders. They are not evidence of real work and cannot be accepted as verification.",
    ),
    notes: ["This provider is a test double. Prefer the manual provider for real work."],
  }),
};

export const PROVIDERS: AgentProvider[] = [manualProvider, mockProvider];

export function getProvider(key: string): AgentProvider | undefined {
  return PROVIDERS.find((provider) => provider.key === key);
}

export function listProviders(): AgentProvider[] {
  return [...PROVIDERS];
}
