import { notFound } from "next/navigation";
import type { Issue, Project } from "@/domain/types";
import { isDomainError } from "@/domain/errors";
import type { Foreman } from "@/services";

/** Loads a project or renders the 404 page; keeps pages free of try/catch noise. */
export function loadProject(foreman: Foreman, projectId: string): Project {
  try {
    return foreman.projects.get(projectId);
  } catch (error) {
    if (isDomainError(error)) notFound();
    throw error;
  }
}

export function loadIssue(foreman: Foreman, issueId: string): Issue {
  try {
    return foreman.issues.get(issueId);
  } catch (error) {
    if (isDomainError(error)) notFound();
    throw error;
  }
}
