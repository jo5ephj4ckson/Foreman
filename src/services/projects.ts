import { newId, slugify, uniqueSlug } from "@/domain/id";
import {
  CONSTRAINT_CATEGORIES,
  PROJECT_TYPES,
  type Actor,
  type ConstraintCategory,
  type Project,
  type ProjectConstraint,
  type ProjectStatus,
  type ProjectType,
} from "@/domain/types";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import {
  toConstraint,
  toProject,
  type ConstraintRow,
  type ProjectRow,
} from "@/db/mappers";
import {
  enumList,
  optionalEnum,
  optionalText,
  recordActivity,
  requireEnum,
  requireHuman,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";
import { limitOf } from "@/services/context";

export interface CreateProjectInput {
  name: string;
  mission: string;
  description?: string | null;
  projectType?: ProjectType;
  repoReference?: string | null;
}

export interface AddConstraintInput {
  projectId: string;
  statement: string;
  rationale?: string | null;
  category?: ConstraintCategory;
}

export class ProjectsService {
  constructor(private readonly ctx: ServiceContext) {}

  list(includeArchived = false): Project[] {
    const sql = includeArchived
      ? "SELECT * FROM projects ORDER BY created_at ASC"
      : "SELECT * FROM projects WHERE status = 'active' ORDER BY created_at ASC";
    return this.ctx.db.prepare(sql).all<ProjectRow>().map(toProject);
  }

  get(projectId: string): Project {
    return requireProject(this.ctx, projectId);
  }

  getBySlug(slug: string): Project | null {
    const row = this.ctx.db.prepare("SELECT * FROM projects WHERE slug = ?").get<ProjectRow>(slug);
    return row ? toProject(row) : null;
  }

  create(actor: Actor, input: CreateProjectInput): Project {
    requireHuman(actor, "Creating a project");
    const name = requireText(input.name, "Project name", { min: 2, max: 120 });
    const mission = requireText(input.mission, "Project mission", { min: 10, max: 5000 });
    const description = optionalText(input.description, "Description", 5000);
    const projectType = optionalEnum(input.projectType, PROJECT_TYPES, "Project type") ?? "software";
    const repoReference = optionalText(input.repoReference, "Repository reference", 500);

    const exists = (candidate: string) =>
      Boolean(this.ctx.db.prepare("SELECT 1 AS found FROM projects WHERE slug = ?").get<{ found: number }>(candidate));
    const slug = uniqueSlug(slugify(name), exists);
    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO projects (
            id, name, slug, mission, description, project_type, status,
            repo_reference, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        )
        .run(id, name, slug, mission, description, projectType, repoReference, actor.id, now, now);

      const project = requireProject(this.ctx, id);
      recordActivity(this.ctx, {
        projectId: id,
        actor,
        action: "project.created",
        summary: `Project “${name}” created with a mission and no constraints yet.`,
        entityType: "project",
        entityId: id,
        after: { name, mission, projectType },
      });
      return project;
    });
  }

  updateMission(actor: Actor, projectId: string, mission: string, reason?: string | null): Project {
    requireHuman(actor, "Changing the project mission");
    const before = requireProject(this.ctx, projectId);
    const nextMission = requireText(mission, "Project mission", { min: 10, max: 5000 });
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE projects SET mission = ?, updated_at = ? WHERE id = ?")
        .run(nextMission, now, projectId);
      recordActivity(this.ctx, {
        projectId,
        actor,
        action: "project.mission_updated",
        summary: `Project mission updated (${reason?.trim() || "no reason supplied"}).`,
        entityType: "project",
        entityId: projectId,
        before: { mission: before.mission },
        after: { mission: nextMission },
      });
      return requireProject(this.ctx, projectId);
    });
  }

  archive(actor: Actor, projectId: string, reason: string): Project {
    requireHuman(actor, "Archiving a project");
    const project = requireProject(this.ctx, projectId);
    if (project.status === "archived") throw new ConflictError("Project is already archived.");
    const note = requireText(reason, "Archive reason", { min: 5, max: 1000 });
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE projects SET status = 'archived', updated_at = ? WHERE id = ?")
        .run(this.ctx.now(), projectId);
      recordActivity(this.ctx, {
        projectId,
        actor,
        action: "project.archived",
        summary: `Project archived: ${note}`,
        entityType: "project",
        entityId: projectId,
        before: { status: project.status },
        after: { status: "archived" },
      });
    });
    return requireProject(this.ctx, projectId);
  }

  /* ------------------------------------------------------------ constraints */

  addConstraint(actor: Actor, input: AddConstraintInput): ProjectConstraint {
    requireHuman(actor, "Adding a project constraint");
    requireProject(this.ctx, input.projectId);
    const statement = requireText(input.statement, "Constraint statement", { min: 5, max: 2000 });
    const category = optionalEnum(input.category, CONSTRAINT_CATEGORIES, "Constraint category") ?? "non_negotiable";
    const rationale = optionalText(input.rationale, "Constraint rationale", 2000);
    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO project_constraints (
            id, project_id, statement, rationale, category, status, superseded_by_id,
            source, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, 'active', NULL, 'human', ?, ?)`,
        )
        .run(id, input.projectId, statement, rationale, category, actor.id, now);

      recordActivity(this.ctx, {
        projectId: input.projectId,
        actor,
        action: "constraint.added",
        summary: `Constraint added (${category.replace(/_/g, " ")}): ${statement}`,
        entityType: "project_constraint",
        entityId: id,
        after: { statement, category, rationale },
      });

      const row = this.ctx.db
        .prepare("SELECT * FROM project_constraints WHERE id = ?")
        .get<ConstraintRow>(id);
      if (!row) throw new NotFoundError("Constraint was not persisted.");
      return toConstraint(row);
    });
  }

  supersedeConstraint(
    actor: Actor,
    constraintId: string,
    input: { statement: string; rationale?: string | null; category?: ConstraintCategory },
  ): ProjectConstraint {
    requireHuman(actor, "Replacing a project constraint");
    const existing = this.constraintById(constraintId);
    if (existing.status !== "active") throw new ConflictError("Only an active constraint can be superseded.");
    const statement = requireText(input.statement, "Constraint statement", { min: 5, max: 2000 });
    const rationale = optionalText(input.rationale, "Constraint rationale", 2000);
    const category = optionalEnum(input.category, CONSTRAINT_CATEGORIES, "Constraint category") ?? existing.category;
    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO project_constraints (
            id, project_id, statement, rationale, category, status, superseded_by_id,
            source, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, 'active', NULL, 'human', ?, ?)`,
        )
        .run(id, existing.projectId, statement, rationale, category, actor.id, now);
      this.ctx.db
        .prepare(
          "UPDATE project_constraints SET status = 'superseded', superseded_by_id = ? WHERE id = ?",
        )
        .run(id, constraintId);

      recordActivity(this.ctx, {
        projectId: existing.projectId,
        actor,
        action: "constraint.superseded",
        summary: `Constraint replaced: “${existing.statement}” → “${statement}”`,
        entityType: "project_constraint",
        entityId: id,
        before: { id: existing.id, statement: existing.statement },
        after: { id, statement },
      });

      const row = this.ctx.db
        .prepare("SELECT * FROM project_constraints WHERE id = ?")
        .get<ConstraintRow>(id);
      if (!row) throw new NotFoundError("Constraint was not persisted.");
      return toConstraint(row);
    });
  }

  retireConstraint(actor: Actor, constraintId: string, reason: string): ProjectConstraint {
    requireHuman(actor, "Retiring a project constraint");
    const existing = this.constraintById(constraintId);
    if (existing.status !== "active") throw new ConflictError("Only an active constraint can be retired.");
    const note = requireText(reason, "Retirement reason", { min: 5, max: 1000 });
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE project_constraints SET status = 'retired' WHERE id = ?")
        .run(constraintId);
      recordActivity(this.ctx, {
        projectId: existing.projectId,
        actor,
        action: "constraint.retired",
        summary: `Constraint retired: ${existing.statement}`,
        entityType: "project_constraint",
        entityId: constraintId,
        before: { status: existing.status },
        after: { status: "retired" },
        metadata: { reason: note },
      });
    });
    return this.constraintById(constraintId);
  }

  listConstraints(projectId: string, options: { status?: "active" | "retired" | "superseded" } = {}): ProjectConstraint[] {
    requireProject(this.ctx, projectId);
    const limit = 500;
    if (options.status) {
      return this.ctx.db
        .prepare(
          "SELECT * FROM project_constraints WHERE project_id = ? AND status = ? ORDER BY created_at ASC LIMIT ?",
        )
        .all<ConstraintRow>(projectId, options.status, limit)
        .map(toConstraint);
    }
    return this.ctx.db
      .prepare("SELECT * FROM project_constraints WHERE project_id = ? ORDER BY created_at ASC LIMIT ?")
      .all<ConstraintRow>(projectId, limit)
      .map(toConstraint);
  }

  activeConstraints(projectId: string): ProjectConstraint[] {
    return this.listConstraints(projectId, { status: "active" });
  }

  constraintById(constraintId: string): ProjectConstraint {
    const row = this.ctx.db
      .prepare("SELECT * FROM project_constraints WHERE id = ?")
      .get<ConstraintRow>(constraintId);
    if (!row) throw new NotFoundError(`Constraint ${constraintId} was not found.`);
    return toConstraint(row);
  }
}

/* Re-exported for tests and callers that filter by status. */
export type { ProjectStatus };
export const PROJECT_TYPE_OPTIONS: ProjectType[] = [...PROJECT_TYPES];
export const CONSTRAINT_CATEGORY_OPTIONS: ConstraintCategory[] = [...CONSTRAINT_CATEGORIES];
