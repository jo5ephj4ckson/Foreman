"use server";

import { getForeman, ownerActor } from "@/services";
import { formBool, formOptional, formText, runFormAction } from "@/server/forms";

export async function registerAgentAction(formData: FormData): Promise<void> {
  await runFormAction({
    path: "/agents",
    success: "Agent registered. Registering an agent grants it no capabilities by itself.",
    action: () =>
      getForeman().agents.register(ownerActor(), {
        name: formText(formData, "name"),
        role: formText(formData, "role") as never,
        providerKey: formText(formData, "providerKey"),
        description: formOptional(formData, "description"),
        capabilities: formText(formData, "capabilities")
          .split(",")
          .map((capability) => capability.trim())
          .filter(Boolean),
        trustLevel: formText(formData, "trustLevel") as never,
      }),
  });
}

export async function setAgentEnabledAction(formData: FormData): Promise<void> {
  await runFormAction({
    path: "/agents",
    success: "Agent availability updated.",
    action: () =>
      getForeman().agents.setEnabled(
        ownerActor(),
        formText(formData, "agentId"),
        formBool(formData, "enabled"),
        formText(formData, "reason"),
      ),
  });
}
