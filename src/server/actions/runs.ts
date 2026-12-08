"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formList,
  formLines,
  formNumber,
  formOptional,
  formText,
  runFormAction,
} from "@/server/forms";

export async function prepareRunAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: (result: { run: { id: string; simulated: boolean }; taskPackage: { itemCount: number } }) =>
      `Run prepared${result.run.simulated ? " (simulated test double)" : ""} with ${
        result.taskPackage.itemCount
      } context items. The exact package is stored before dispatch.`,
    action: () =>
      getForeman().runs.prepare(ownerActor(), {
        issueId,
        agentId: formText(formData, "agentId"),
        runKind: formText(formData, "runKind") as never,
        authorizationId: formOptional(formData, "authorizationId"),
        purpose: formOptional(formData, "purpose"),
      }),
  });
}

export async function dispatchRunAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Run marked as dispatched. Record the exact result when it returns.",
    action: () => getForeman().runs.dispatch(ownerActor(), formText(formData, "runId")),
  });
}

export async function recordRunResultAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  const findings = [] as Array<Record<string, unknown>>;
  const findingTitle = formOptional(formData, "findingTitle");
  const findingStatement = formOptional(formData, "findingStatement");
  if (findingTitle && findingStatement) {
    findings.push({
      title: findingTitle,
      statement: findingStatement,
      kind: formOptional(formData, "findingKind") ?? "finding",
      provenance: formOptional(formData, "findingProvenance") ?? "agent_discovered",
      confidence: formOptional(formData, "findingConfidence") ?? undefined,
      evidence: formOptional(formData, "findingEvidence"),
    });
  }
  const inputTokens = formNumber(formData, "inputTokens");
  const outputTokens = formNumber(formData, "outputTokens");
  const tokenUsage =
    inputTokens !== undefined || outputTokens !== undefined
      ? {
          ...(inputTokens !== undefined ? { input: inputTokens } : {}),
          ...(outputTokens !== undefined ? { output: outputTokens } : {}),
          ...(inputTokens !== undefined && outputTokens !== undefined
            ? { total: inputTokens + outputTokens }
            : {}),
        }
      : null;

  await runFormAction({
    path: `/issues/${issueId}`,
    success: (result: { run: { agentClaim: string | null }; flags: unknown[] }) =>
      `Result recorded as an agent claim (${result.run.agentClaim ?? "unknown"}), not as verification.${
        result.flags.length > 0 ? ` ${result.flags.length} contradiction flag(s) raised.` : ""
      }`,
    action: () =>
      getForeman().runs.recordResult(ownerActor(), formText(formData, "runId"), {
        claim: formText(formData, "claim") as never,
        claimSummary: formText(formData, "claimSummary"),
        rawResult: formOptional(formData, "rawResult"),
        reportedActions: formList(formData, "reportedActions") as never,
        reportedChanges: formLines(formData, "reportedChanges"),
        findings: findings as never,
        tokenUsage,
        costUsd: formNumber(formData, "costUsd") ?? null,
        errorText: formOptional(formData, "errorText"),
      }),
  });
}

export async function recordRunFailureAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Run marked failed. The failure is preserved in history.",
    action: () =>
      getForeman().runs.recordFailure(
        ownerActor(),
        formText(formData, "runId"),
        formText(formData, "errorText"),
      ),
  });
}

export async function addRunFeedbackAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Human feedback attached to the run.",
    action: () =>
      getForeman().runs.addHumanFeedback(
        ownerActor(),
        formText(formData, "runId"),
        formText(formData, "feedback"),
      ),
  });
}

export async function cancelRunAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Run cancelled.",
    action: () =>
      getForeman().runs.cancel(ownerActor(), formText(formData, "runId"), formText(formData, "reason")),
  });
}
