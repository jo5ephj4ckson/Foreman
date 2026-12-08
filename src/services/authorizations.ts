import { newId } from "@/domain/id";
import {
  AUTHORIZATION_SCOPES,
  AUTHORIZED_ACTIONS,
  type Actor,
  type Authorization,
  type AuthorizationScope,
  type AuthorizedAction,
} from "@/domain/types";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { DEFAULT_SCOPE_ACTIONS, SENSITIVE_ACTIONS } from "@/domain/authorization/scopes";
import { toAuthorization, type AuthorizationRow } from "@/db/mappers";
import {
  enumList,
  limitOf,
  optionalEnum,
  recordActivity,
  requireEnum,
  requireHuman,
  requireIssueInProject,
  requireProject,
  requireText,
  type ServiceContext,
} from "@/services/context";
import { isAuthorizationActive } from "@/domain/authorization/policy";

export interface GrantAuthorizationInput {
  projectId: string;
  issueId: string;
  scope: AuthorizationScope;
  statement: string;
  permittedActions?: AuthorizedAction[];
  excludedActions?: AuthorizedAction[];
  expiresAt?: string | null;
  decisionId?: string | null;
}

const NON_IMPLEMENTATION_FORBIDDEN: AuthorizedAction[] = [
  "modify_files",
  "run_commands",
  "network_write",
  "deploy",
  "use_credentials",
];

/**
 * Authorizations are explicit, scoped and revocable grants made by a human.
 *
 * They are deliberately not implied by workflow state: "investigate this" grants
 * read-only investigation, never changes, and an implementation authorization
 * requires an accepted decision attached to the same issue.
 */
export class AuthorizationsService {
  constructor(private readonly ctx: ServiceContext) {}

  grant(actor: Actor, input: GrantAuthorizationInput): Authorization {
    requireHuman(actor, "Granting authorization");
    const project = requireProject(this.ctx, input.projectId);
    const issue = requireIssueInProject(this.ctx, input.projectId, input.issueId);
    const scope = requireEnum(input.scope, AUTHORIZATION_SCOPES, "Authorization scope");
    const statement = requireText(input.statement, "Authorization statement", { min: 10, max: 2000 });
    const permitted = input.permittedActions
      ? enumList(input.permittedActions, AUTHORIZED_ACTIONS, "Permitted actions")
      : [...DEFAULT_SCOPE_ACTIONS[scope]];
    const excluded = enumList(input.excludedActions, AUTHORIZED_ACTIONS, "Excluded actions");

    if (permitted.length === 0) {
      throw new ValidationError("An authorization must permit at least one action.");
    }
    if (scope !== "implementation") {
      const forbidden = permitted.filter((action) => NON_IMPLEMENTATION_FORBIDDEN.includes(action));
      if (forbidden.length > 0) {
        throw new AuthorizationError(
          `A ${scope} authorization cannot include ${forbidden.join(", ")}. Use implementation scope after an accepted decision.`,
          { scope, forbidden },
        );
      }
    }
    if (scope === "implementation" && !permitted.includes("modify_files")) {
      throw new ValidationError(
        "Implementation scope must permit “modify_files”, otherwise it cannot authorize implementation.",
      );
    }

    let decisionId: string | null = null;
    if (scope === "implementation") {
      if (!input.decisionId) {
        throw new AuthorizationError(
          "An implementation authorization requires an accepted decision linked to this issue.",
        );
      }
      const decision = this.ctx.db
        .prepare("SELECT id, project_id, issue_id, status, title FROM decisions WHERE id = ?")
        .get<{ id: string; project_id: string; issue_id: string | null; status: string; title: string }>(
          input.decisionId,
        );
      if (!decision) throw new NotFoundError("Decision not found.");
      if (decision.project_id !== input.projectId) throw new NotFoundError("Decision is from another project.");
      if (decision.issue_id !== issue.id) {
        throw new ValidationError("The decision must be linked to this issue to authorize implementation.");
      }
      if (decision.status !== "accepted") {
        throw new AuthorizationError("The decision must be accepted by a human before implementation can be authorized.");
      }
      decisionId = decision.id;
    }

    let expiresAt: string | null = null;
    if (input.expiresAt) {
      const parsed = Date.parse(input.expiresAt);
      if (Number.isNaN(parsed)) throw new ValidationError("Expiry must be a valid date/time.");
      if (parsed <= Date.parse(this.ctx.now())) throw new ValidationError("Expiry must be in the future.");
      expiresAt = new Date(parsed).toISOString();
    }

    const id = newId();
    const now = this.ctx.now();
    const sensitive = permitted.filter((action) => SENSITIVE_ACTIONS.includes(action));

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO authorizations (
            id, project_id, issue_id, scope, statement, permitted_actions, excluded_actions,
            status, granted_by_type, granted_by_id, granted_at, expires_at,
            revoked_at, revoked_reason, decision_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, NULL, ?, ?)`,
        )
        .run(
          id,
          input.projectId,
          issue.id,
          scope,
          statement,
          JSON.stringify(permitted),
          JSON.stringify(excluded),
          actor.type,
          actor.id,
          now,
          expiresAt,
          decisionId,
          now,
        );

      recordActivity(this.ctx, {
        projectId: input.projectId,
        issueId: issue.id,
        actor,
        action: "authorization.granted",
        summary: `Authorized ${scope} for “${issue.title}”: ${permitted.join(", ")}`,
        entityType: "authorization",
        entityId: id,
        after: {
          scope,
          statement,
          permittedActions: permitted,
          excludedActions: excluded,
          expiresAt,
          decisionId,
        },
        metadata: {
          sensitiveActions: sensitive,
          project: project.name,
        },
      });

      return this.get(id);
    });
  }

  revoke(actor: Actor, authorizationId: string, reason: string): Authorization {
    requireHuman(actor, "Revoking authorization");
    const authorization = this.get(authorizationId);
    if (authorization.status !== "active") {
      throw new ConflictError(`Authorization is already ${authorization.status}.`);
    }
    const note = requireText(reason, "Revocation reason", { min: 5, max: 1000 });
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          "UPDATE authorizations SET status = 'revoked', revoked_at = ?, revoked_reason = ? WHERE id = ?",
        )
        .run(now, note, authorizationId);

      recordActivity(this.ctx, {
        projectId: authorization.projectId,
        issueId: authorization.issueId,
        actor,
        action: "authorization.revoked",
        summary: `Authorization revoked (${authorization.scope}): ${note}`,
        entityType: "authorization",
        entityId: authorizationId,
        before: { status: authorization.status },
        after: { status: "revoked", revokedAt: now },
        metadata: { reason: note },
      });

      return this.get(authorizationId);
    });
  }

  get(authorizationId: string): Authorization {
    const row = this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE id = ?")
      .get<AuthorizationRow>(authorizationId);
    if (!row) throw new NotFoundError(`Authorization ${authorizationId} was not found.`);
    return toAuthorization(row);
  }

  listForIssue(issueId: string, options: { includeInactive?: boolean } = {}): Authorization[] {
    const includeInactive = options.includeInactive ?? true;
    const sql = includeInactive
      ? "SELECT * FROM authorizations WHERE issue_id = ? ORDER BY granted_at DESC LIMIT ?"
      : "SELECT * FROM authorizations WHERE issue_id = ? AND status = 'active' ORDER BY granted_at DESC LIMIT ?";
    return this.ctx.db
      .prepare(sql)
      .all<AuthorizationRow>(issueId, limitOf(undefined, 200, 500))
      .map(toAuthorization);
  }

  activeForIssue(issueId: string, scopes?: AuthorizationScope[]): Authorization[] {
    const now = this.ctx.now();
    return this.listForIssue(issueId).filter(
      (authorization) =>
        isAuthorizationActive(authorization, now) &&
        (!scopes || scopes.includes(authorization.scope)),
    );
  }

  activeForProject(projectId: string): Authorization[] {
    const now = this.ctx.now();
    return this.ctx.db
      .prepare("SELECT * FROM authorizations WHERE project_id = ? ORDER BY granted_at DESC LIMIT ?")
      .all<AuthorizationRow>(projectId, limitOf(undefined, 500, 1000))
      .map(toAuthorization)
      .filter((authorization) => isAuthorizationActive(authorization, now));
  }

  optionalScope(value: unknown): AuthorizationScope | null {
    return optionalEnum(value, AUTHORIZATION_SCOPES, "Authorization scope");
  }
}
