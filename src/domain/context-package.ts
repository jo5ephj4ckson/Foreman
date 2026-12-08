import type {
  Authorization,
  ContextPackageItem,
  ContextPackageSection,
  Decision,
  FailedApproach,
  Finding,
  Issue,
  KnowledgeEntry,
  Observation,
  Project,
  ProjectConstraint,
} from "@/domain/types";
import { PROVENANCE_LABELS } from "@/domain/types";

/**
 * Builds a focused context package for a single delegated run.
 *
 * Design rules:
 * - Only this project's data may appear. The caller queries by project id.
 * - Superseded and retracted knowledge is excluded.
 * - Inferences are never presented as facts; they appear in a separately
 *   labelled section and every item carries its provenance.
 * - The package is a snapshot: what the agent received is stored verbatim, so a
 *   later project change cannot rewrite the history of the handoff.
 * - Foreman does not scan project text for secrets. Selected observations,
 *   findings and knowledge are copied verbatim; humans must not paste
 *   credentials or tokens into those records.
 */

export interface PackageSources {
  project: Project;
  issue: Issue;
  observation: Observation | null;
  constraints: ProjectConstraint[];
  knowledge: KnowledgeEntry[];
  findings: Finding[];
  failedApproaches: FailedApproach[];
  decisions: Decision[];
  authorization: Authorization | null;
}

export interface BuiltContextPackage {
  sections: ContextPackageSection[];
  renderedText: string;
  tokenEstimate: number;
  itemCount: number;
  excluded: string[];
}

const MAX_FAILED_APPROACHES = 8;
const MAX_REFERENCES = 10;
const MAX_HYPOTHESES = 5;

function item(
  text: string,
  sourceType: ContextPackageItem["sourceType"],
  sourceId: string,
  provenance: ContextPackageItem["provenance"] = null,
  note?: string,
): ContextPackageItem {
  return { text, sourceType, sourceId, provenance, ...(note ? { note } : {}) };
}

function knowledgeToItem(entry: KnowledgeEntry): ContextPackageItem {
  return item(entry.body, "knowledge", entry.id, entry.provenance, entry.title);
}

function section(title: string, items: ContextPackageItem[]): ContextPackageSection {
  return { title, items };
}

function provenanceTag(provenance: ContextPackageItem["provenance"]): string {
  return provenance ? ` [${PROVENANCE_LABELS[provenance]}]` : "";
}

export function renderSections(sections: ContextPackageSection[]): string {
  const parts: string[] = [];
  for (const current of sections) {
    if (current.items.length === 0) continue;
    parts.push(`### ${current.title}`);
    for (const currentItem of current.items) {
      const note = currentItem.note ? `${currentItem.note}: ` : "";
      parts.push(`- ${note}${currentItem.text}${provenanceTag(currentItem.provenance)}`);
    }
    parts.push("");
  }
  return parts.join("\n").trim();
}

export function buildContextPackage(sources: PackageSources): BuiltContextPackage {
  const excluded: string[] = [];
  const sections: ContextPackageSection[] = [];

  sections.push(
    section("Project mission", [
      item(sources.project.mission, "project", sources.project.id, "human_provided", "Mission"),
    ]),
  );

  const activeConstraints = sources.constraints.filter((constraint) => constraint.status === "active");
  sections.push(
    section(
      "Non-negotiable constraints",
      activeConstraints.map((constraint) =>
        item(constraint.statement, "constraint", constraint.id, "human_provided", constraint.category.replace(/_/g, " ")),
      ),
    ),
  );

  const issueItems: ContextPackageItem[] = [
    item(sources.issue.problemStatement, "issue", sources.issue.id, "human_provided", "Problem statement"),
  ];
  if (sources.issue.expectedBehavior) {
    issueItems.push(
      item(sources.issue.expectedBehavior, "issue", sources.issue.id, "human_provided", "Expected behavior"),
    );
  }
  if (sources.issue.knownExceptions) {
    issueItems.push(
      item(sources.issue.knownExceptions, "issue", sources.issue.id, "human_provided", "Known exceptions"),
    );
  }
  if (sources.issue.requiredInvestigation) {
    issueItems.push(
      item(sources.issue.requiredInvestigation, "issue", sources.issue.id, "human_provided", "Required investigation"),
    );
  }
  if (!sources.issue.expectedBehavior) {
    issueItems.push(
      item(
        "Not supplied by the human owner. Do not invent expected behavior; ask or report it as an open question.",
        "issue",
        sources.issue.id,
        null,
        "Unknowns",
      ),
    );
  }
  sections.push(section("Structured issue", issueItems));

  if (sources.observation) {
    sections.push(
      section("Original human report (verbatim, immutable)", [
        item(sources.observation.rawText, "observation", sources.observation.id, "human_provided"),
      ]),
    );
  }

  if (sources.authorization) {
    const authorization = sources.authorization;
    sections.push(
      section("Authorization boundary", [
        item(authorization.statement, "authorization", authorization.id, "human_provided", `Scope: ${authorization.scope}`),
        item(
          `Permitted actions: ${authorization.permittedActions.join(", ") || "none"}. Excluded: ${
            authorization.excludedActions.join(", ") || "none"
          }.`,
          "authorization",
          authorization.id,
          null,
        ),
        item(
          authorization.expiresAt
            ? `This authorization expires at ${authorization.expiresAt}.`
            : "No expiry was set for this authorization.",
          "authorization",
          authorization.id,
          null,
        ),
      ]),
    );
  } else {
    sections.push(
      section("Authorization boundary", [
        item(
          "No authorization is attached to this run. Do not act; report that authorization is missing.",
          "authorization",
          sources.issue.id,
          null,
        ),
      ]),
    );
    excluded.push("No authorization record was available.");
  }

  const linkedAccepted = sources.decisions.filter(
    (decision) => decision.status === "accepted" && decision.issueId === sources.issue.id,
  );
  // Acceptance is the authority, not who drafted the proposal. An accepted
  // project-level decision is included even if an agent recommended it.
  const projectAccepted = sources.decisions.filter(
    (decision) => decision.status === "accepted" && decision.issueId === null,
  );
  sections.push(
    section(
      "Accepted human decisions",
      [...linkedAccepted, ...projectAccepted].map((decision) =>
        item(decision.decision, "decision", decision.id, decision.provenance, decision.title),
      ),
    ),
  );

  const rejected = sources.decisions.filter(
    (decision) =>
      decision.status === "rejected" &&
      (decision.issueId === sources.issue.id || decision.issueId === null),
  );
  sections.push(
    section(
      "Rejected decisions — do not re-propose without new evidence",
      rejected.map((decision) =>
        item(
          `Proposed: ${decision.decision}. The owner rejected this direction; read the recorded human decision for the reason.`,
          "decision",
          decision.id,
          decision.provenance,
          decision.title,
        ),
      ),
    ),
  );

  const activeFindings = sources.findings.filter((finding) => finding.status === "active");
  sections.push(
    section(
      "Investigation findings",
      activeFindings.map((finding) =>
        item(
          finding.evidence ? `${finding.statement} (evidence: ${finding.evidence})` : finding.statement,
          "finding",
          finding.id,
          finding.provenance,
          `${finding.kind.replace(/_/g, " ")}${finding.confidence ? `, ${finding.confidence} confidence` : ""}`,
        ),
      ),
    ),
  );

  const sortedFailures = [...sources.failedApproaches].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const includedFailures = sortedFailures.slice(0, MAX_FAILED_APPROACHES);
  if (sortedFailures.length > includedFailures.length) {
    excluded.push(
      `${sortedFailures.length - includedFailures.length} older failed approach(es) omitted from this package.`,
    );
  }
  sections.push(
    section(
      "Previously failed approaches — do not repeat without new evidence",
      includedFailures.map((failure) =>
        item(
          `Approach: ${failure.approach}\n  Why it failed: ${failure.whyFailed}`,
          "failed_approach",
          failure.id,
          failure.provenance,
          failure.title,
        ),
      ),
    ),
  );

  const behaviors = sources.knowledge.filter(
    (entry) =>
      entry.status === "active" &&
      (entry.kind === "known_behavior" || entry.kind === "expected_behavior" || entry.kind === "goal"),
  );
  sections.push(section("Known and expected behaviors", behaviors.map(knowledgeToItem)));

  const rejectedKnowledge = sources.knowledge.filter(
    (entry) =>
      entry.status === "active" &&
      (entry.kind === "architecture_decision" ||
        entry.kind === "rejected_approach" ||
        entry.kind === "regression" ||
        // Rejected-decision reasons are stored as human_decision knowledge.
        // Accepted decisions already appear above; avoid duplicating them.
        (entry.kind === "human_decision" && !entry.title.startsWith("Decision: "))),
  );
  sections.push(
    section(
      "Architecture decisions, rejected approaches and regressions",
      rejectedKnowledge.map(knowledgeToItem),
    ),
  );

  const references = sources.knowledge.filter(
    (entry) => entry.status === "active" && entry.kind === "reference",
  );
  if (references.length > MAX_REFERENCES) {
    excluded.push(`${references.length - MAX_REFERENCES} older reference(s) omitted from this package.`);
  }
  sections.push(
    section(
      "Authoritative references",
      references.slice(0, MAX_REFERENCES).map(knowledgeToItem),
    ),
  );

  const openQuestions = [
    ...sources.knowledge
      .filter((entry) => entry.status === "active" && entry.kind === "open_question")
      .map(knowledgeToItem),
    ...activeFindings
      .filter((finding) => finding.kind === "open_question" || finding.kind === "assumption")
      .map((finding) =>
        item(finding.statement, "finding", finding.id, finding.provenance, "open question / assumption"),
      ),
  ];
  sections.push(section("Open questions and assumptions", openQuestions));

  const hypotheses = [
    ...sources.knowledge
      .filter((entry) => entry.status === "active" && entry.provenance === "agent_inferred")
      .map(knowledgeToItem),
    ...activeFindings
      .filter((finding) => finding.provenance === "agent_inferred")
      .map((finding) =>
        item(finding.statement, "finding", finding.id, finding.provenance, finding.title),
      ),
  ].slice(0, MAX_HYPOTHESES);
  sections.push(
    section(
      "Working hypotheses — unverified, not project facts",
      hypotheses.map((hypothesis) => ({ ...hypothesis })),
    ),
  );

  const supersededCurrent = sources.knowledge.filter(
    (entry) => entry.status === "superseded" || entry.supersededById !== null,
  ).length;
  if (supersededCurrent > 0) {
    excluded.push(`${supersededCurrent} superseded knowledge entr${supersededCurrent === 1 ? "y" : "ies"} excluded.`);
  }
  const retracted = sources.knowledge.filter((entry) => entry.status === "retracted").length;
  if (retracted > 0) {
    excluded.push(`${retracted} retracted knowledge entr${retracted === 1 ? "y" : "ies"} excluded.`);
  }
  excluded.push(
    "Foreman does not scan this text for secrets. Never paste credentials or tokens into observations, knowledge, artifacts or task packages; selected text is copied verbatim. Grant capabilities explicitly per run.",
  );

  const itemCount = sections.reduce((count, current) => count + current.items.length, 0);
  const renderedText = renderSections(sections);

  return {
    sections,
    renderedText,
    tokenEstimate: Math.ceil(renderedText.length / 4),
    itemCount,
    excluded,
  };
}
