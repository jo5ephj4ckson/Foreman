"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formList,
  formOptional,
  formIsoDate,
  formText,
  runFormAction,
} from "@/server/forms";

export async function grantAuthorizationAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  const selectedActions = formList(formData, "permittedActions");
  await runFormAction({
    path: `/issues/${issueId}`,
    success:
      "Authorization recorded. It covers only the listed actions and is auditable and revocable.",
    action: () =>
      getForeman().authorizations.grant(ownerActor(), {
        projectId: formText(formData, "projectId"),
        issueId,
        scope: formText(formData, "scope") as never,
        statement: formText(formData, "statement"),
        permittedActions: selectedActions.length > 0 ? (selectedActions as never) : undefined,
        excludedActions: formList(formData, "excludedActions") as never,
        expiresAt: formIsoDate(formData, "expiresAt"),
        decisionId: formOptional(formData, "decisionId"),
      }),
  });
}

export async function revokeAuthorizationAction(formData: FormData): Promise<void> {
  const issueId = formText(formData, "issueId");
  await runFormAction({
    path: `/issues/${issueId}`,
    success: "Authorization revoked. It can no longer be used to prepare or dispatch runs.",
    action: () =>
      getForeman().authorizations.revoke(
        ownerActor(),
        formText(formData, "authorizationId"),
        formText(formData, "reason"),
      ),
  });
}
