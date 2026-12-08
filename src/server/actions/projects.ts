"use server";

import { getForeman, ownerActor } from "@/services";
import {
  formOptional,
  formText,
  runCreateAction,
  runFormAction,
} from "@/server/forms";

export async function createProjectAction(formData: FormData): Promise<void> {
  await runCreateAction(
    "/projects",
    () =>
      getForeman().projects.create(ownerActor(), {
        name: formText(formData, "name"),
        mission: formText(formData, "mission"),
        description: formOptional(formData, "description"),
        projectType: formOptional(formData, "projectType") as never,
        repoReference: formOptional(formData, "repoReference"),
      }),
    (project) => `/projects/${project.id}`,
    "Project created. Record its mission constraints before delegating work.",
  );
}

export async function updateMissionAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  await runFormAction({
    path: `/projects/${projectId}`,
    success: "Mission updated; the change is in the audit trail.",
    action: () =>
      getForeman().projects.updateMission(
        ownerActor(),
        projectId,
        formText(formData, "mission"),
        formOptional(formData, "reason"),
      ),
  });
}

export async function addConstraintAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  await runFormAction({
    path: `/projects/${projectId}`,
    success: "Constraint recorded as human-provided, non-negotiable project knowledge.",
    action: () =>
      getForeman().projects.addConstraint(ownerActor(), {
        projectId,
        statement: formText(formData, "statement"),
        rationale: formOptional(formData, "rationale"),
        category: formOptional(formData, "category") as never,
      }),
  });
}

export async function retireConstraintAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const constraintId = formText(formData, "constraintId");
  await runFormAction({
    path: `/projects/${projectId}`,
    success: "Constraint retired. Existing history was not rewritten.",
    action: () =>
      getForeman().projects.retireConstraint(
        ownerActor(),
        constraintId,
        formText(formData, "reason"),
      ),
  });
}

export async function supersedeConstraintAction(formData: FormData): Promise<void> {
  const projectId = formText(formData, "projectId");
  const constraintId = formText(formData, "constraintId");
  await runFormAction({
    path: `/projects/${projectId}`,
    success: "Constraint replaced; the previous version is marked superseded.",
    action: () =>
      getForeman().projects.supersedeConstraint(ownerActor(), constraintId, {
        statement: formText(formData, "statement"),
        rationale: formOptional(formData, "rationale"),
        category: formOptional(formData, "category") as never,
      }),
  });
}
