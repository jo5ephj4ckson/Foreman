"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formOptional,
  formText,
  runFormAction,
} from "@/server/forms";

export async function addKnowledgeAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  await runFormAction({
    path: `/projects/${projectId}/knowledge`,
    success: "Knowledge recorded with human-provided provenance.",
    action: () =>
      getForeman().knowledge.add(ownerActor(), {
        projectId,
        kind: formText(formData, "kind") as never,
        title: formText(formData, "title"),
        body: formText(formData, "body"),
        provenance: (formOptional(formData, "provenance") as never) ?? "human_provided",
        issueId: formOptional(formData, "issueId"),
        tags: formText(formData, "tags")
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      }),
  });
}

export async function supersedeKnowledgeAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const entryId = formText(formData, "entryId");
  await runFormAction({
    path: `/projects/${projectId}/knowledge`,
    success: "Knowledge superseded; the earlier version remains in history.",
    action: () =>
      getForeman().knowledge.supersede(ownerActor(), entryId, {
        title: formText(formData, "title"),
        body: formText(formData, "body"),
        provenance: "human_provided",
      }),
  });
}

export async function retractKnowledgeAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const entryId = formText(formData, "entryId");
  await runFormAction({
    path: `/projects/${projectId}/knowledge`,
    success: "Knowledge retracted. It stays in history but is excluded from future context.",
    action: () =>
      getForeman().knowledge.retract(ownerActor(), entryId, formText(formData, "reason")),
  });
}

export async function promoteKnowledgeAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const entryId = formText(formData, "entryId");
  await runFormAction({
    path: `/projects/${projectId}/knowledge`,
    success: "Knowledge promoted to verified using the recorded evidence.",
    action: () =>
      getForeman().knowledge.promoteToVerified(
        ownerActor(),
        entryId,
        formText(formData, "verificationId"),
      ),
  });
}
