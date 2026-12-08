"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formBool,
  formOptional,
  formText,
  runCreateAction,
  runFormAction,
} from "@/server/forms";

export async function createIssueAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  await runCreateAction(
    `/projects/${projectId}/issues`,
    () =>
      getForeman().issues.create(ownerActor(), {
        projectId,
        title: formText(formData, "title"),
        problemStatement: formText(formData, "problemStatement"),
        expectedBehavior: formOptional(formData, "expectedBehavior"),
        knownExceptions: formOptional(formData, "knownExceptions"),
        requiredInvestigation: formOptional(formData, "requiredInvestigation"),
        issueKind: (formOptional(formData, "issueKind") as never) ?? undefined,
        severity: (formOptional(formData, "severity") as never) ?? undefined,
        requiresHumanVerification: formBool(formData, "requiresHumanVerification"),
      }),
    (issue) => `/issues/${issue.id}`,
    "Issue created in CAPTURED. It needs triage before any work can be authorized.",
  );
}

export async function transitionIssueAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  const transitionId = formText(formData, "transitionId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: (result: { issue: { state: string } }) =>
      `Transition recorded. The issue is now ${result.issue.state.replace(/_/g, " ")}.`,
    action: () =>
      getForeman().issues.transition(ownerActor(), {
        issueId,
        transitionId,
        reason: formOptional(formData, "reason"),
      }),
  });
}

export async function createHumanTaskAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Human-only task recorded and added to the attention queue.",
    action: () =>
      getForeman().humanTasks.create(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        title: formText(formData, "title"),
        detail: formOptional(formData, "detail"),
      }),
  });
}

export async function completeHumanTaskAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Human task completed.",
    action: () => getForeman().humanTasks.complete(ownerActor(), formText(formData, "taskId")),
  });
}

export async function flagContradictionAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Contradiction flag raised. Blocking flags must be resolved by a human.",
    action: () =>
      getForeman().contradictions.flag(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        kind: (formOptional(formData, "kind") as never) ?? "manual",
        severity: formText(formData, "severity") === "advisory" ? "advisory" : "blocking",
        summary: formText(formData, "summary"),
        detail: formOptional(formData, "detail"),
        relatedType: "issue",
        relatedId: issueId,
      }),
  });
}

export async function resolveFlagAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Flag resolution recorded with a human decision.",
    action: () =>
      getForeman().contradictions.resolve(ownerActor(), formText(formData, "flagId"), {
        status: formText(formData, "status") as never,
        note: formOptional(formData, "note"),
      }),
  });
}

export async function attachArtifactAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Artifact reference attached. References are evidence pointers, not verification.",
    action: () =>
      getForeman().artifacts.attach(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        agentRunId: formOptional(formData, "agentRunId"),
        name: formText(formData, "name"),
        kind: formText(formData, "kind") as never,
        reference: formOptional(formData, "reference"),
        content: formOptional(formData, "content"),
        description: formOptional(formData, "description"),
      }),
  });
}

