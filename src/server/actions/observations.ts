"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formBool,
  formOptional,
  formText,
  runCreateAction,
  runFormAction,
} from "@/server/forms";

export async function captureObservationAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const rawText = formText(formData, "rawText");
  await runFormAction({
    path: `/projects/${projectId}/observations`,
    success: "Captured verbatim. Foreman will never rewrite the original wording.",
    action: () =>
      getForeman().observations.capture(ownerActor(), {
        projectId,
        rawText,
      }),
  });
}

export async function interpretObservationAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const observationId = formText(formData, "observationId");
  const assumptions = formText(formData, "assumptions")
    .split(/\r?\n/)
    .map((value) => value.trim())
    .filter(Boolean);
  await runFormAction({
    path: `/projects/${projectId}/observations`,
    success: "Interpretation stored separately from the original wording.",
    action: () =>
      getForeman().observations.interpret(ownerActor(), {
        observationId,
        summary: formText(formData, "summary"),
        observedBehavior: formOptional(formData, "observedBehavior"),
        expectedBehavior: formOptional(formData, "expectedBehavior"),
        knownExceptions: formOptional(formData, "knownExceptions"),
        requiredInvestigation: formOptional(formData, "requiredInvestigation"),
        assumptions,
        provenance: "human_provided",
        model: formOptional(formData, "model"),
      }),
  });
}

export async function confirmInterpretationAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const interpretationId = formText(formData, "interpretationId");
  await runFormAction({
    path: `/projects/${projectId}/observations`,
    success: "Interpretation confirmed by a human. It may now be converted into an issue.",
    action: () =>
      getForeman().observations.confirmInterpretation(ownerActor(), interpretationId),
  });
}

export async function rejectInterpretationAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const interpretationId = formText(formData, "interpretationId");
  await runFormAction({
    path: `/projects/${projectId}/observations`,
    success: "Interpretation rejected. The original observation is untouched.",
    action: () =>
      getForeman().observations.rejectInterpretation(
        ownerActor(),
        interpretationId,
        formText(formData, "reason"),
      ),
  });
}

export async function convertObservationAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const observationId = formText(formData, "observationId");
  await runCreateAction(
    `/projects/${projectId}/observations`,
    () =>
      getForeman().observations.convertToIssue(ownerActor(), {
        observationId,
        title: formText(formData, "title"),
        issueKind: (formOptional(formData, "issueKind") as never) ?? undefined,
        severity: (formOptional(formData, "severity") as never) ?? undefined,
        problemStatement: formOptional(formData, "problemStatement"),
        expectedBehavior: formOptional(formData, "expectedBehavior"),
        knownExceptions: formOptional(formData, "knownExceptions"),
        requiredInvestigation: formOptional(formData, "requiredInvestigation"),
        interpretationId: formOptional(formData, "interpretationId"),
        requiresHumanVerification: formBool(formData, "requiresHumanVerification"),
      }),
    (result) => `/issues/${result.issue.id}`,
    "Observation converted into a structured issue. Original wording is preserved.",
  );
}
