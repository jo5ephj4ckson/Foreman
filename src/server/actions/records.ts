"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formLines,
  formOptional,
  formText,
  runFormAction,
} from "@/server/forms";

export async function addFindingAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Finding recorded with provenance. Agent inferences remain inferences.",
    action: () =>
      getForeman().findings.add(ownerActor(), {
        issueId,
        title: formText(formData, "title"),
        statement: formText(formData, "statement"),
        kind: (formOptional(formData, "kind") as never) ?? "finding",
        provenance: (formOptional(formData, "provenance") as never) ?? "observed",
        confidence: formOptional(formData, "confidence") as never,
        evidence: formOptional(formData, "evidence"),
        agentRunId: formOptional(formData, "agentRunId"),
        contradictsFindingId: formOptional(formData, "contradictsFindingId"),
      }),
  });
}

export async function setFindingStatusAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Finding status changed by a human. Its knowledge entry is no longer supplied to future agents.",
    action: () =>
      getForeman().findings.setStatus(ownerActor(), formText(formData, "findingId"), {
        status: formText(formData, "status") as "superseded" | "refuted",
        reason: formText(formData, "reason"),
      }),
  });
}

export async function recordImplementationAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: (result: { flags: unknown[] }) =>
      `Implementation claim recorded. It is not complete until verification and acceptance.${
        result.flags.length > 0 ? ` ${result.flags.length} contradiction flag(s) raised.` : ""
      }`,
    action: () =>
      getForeman().implementations.record(ownerActor(), {
        issueId,
        summary: formText(formData, "summary"),
        details: formOptional(formData, "details"),
        changedScope: formLines(formData, "changedScope"),
        commitReference: formOptional(formData, "commitReference"),
        claimStatus: formText(formData, "claimStatus") as never,
        evidence: formOptional(formData, "evidence"),
        agentRunId: formOptional(formData, "agentRunId"),
      }),
  });
}

export async function recordVerificationAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success:
      "Verification recorded as append-only evidence. It does not advance the workflow by itself.",
    action: () =>
      getForeman().verifications.record(ownerActor(), {
        issueId,
        kind: formText(formData, "kind") as never,
        method: formText(formData, "method"),
        result: formText(formData, "result") as never,
        performedByType: formText(formData, "performedByType") as never,
        evidence: formOptional(formData, "evidence"),
        notes: formOptional(formData, "notes"),
        implementationId: formOptional(formData, "implementationId"),
        agentRunId: formOptional(formData, "agentRunId"),
      }),
  });
}

export async function recordFailedApproachAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Failed approach recorded. It will be supplied to future agents.",
    action: () =>
      getForeman().failures.record(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        agentRunId: formOptional(formData, "agentRunId"),
        title: formText(formData, "title"),
        approach: formText(formData, "approach"),
        whyFailed: formText(formData, "whyFailed"),
        evidence: formOptional(formData, "evidence"),
      }),
  });
}

export async function proposeDecisionAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  const optionLabels = formLines(formData, "options");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Decision proposed. It has no authority until a human accepts it.",
    action: () =>
      getForeman().decisions.propose(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        title: formText(formData, "title"),
        context: formText(formData, "context"),
        decision: formText(formData, "decision"),
        rationale: formOptional(formData, "rationale"),
        options: optionLabels.map((label) => ({ label })),
        supersedesId: formOptional(formData, "supersedesId"),
      }),
  });
}

export async function acceptDecisionAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Decision accepted by a human. Implementation still requires explicit authorization.",
    action: () =>
      getForeman().decisions.accept(
        ownerActor(),
        formText(formData, "decisionId"),
        formOptional(formData, "rationale"),
      ),
  });
}

export async function rejectDecisionAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Decision rejected with a recorded reason.",
    action: () =>
      getForeman().decisions.reject(
        ownerActor(),
        formText(formData, "decisionId"),
        formText(formData, "reason"),
      ),
  });
}
