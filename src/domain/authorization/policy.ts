import type {
  AgentRunKind,
  Authorization,
  AuthorizedAction,
} from "@/domain/types";
import { AuthorizationError } from "@/domain/errors";
import { SCOPES_FOR_RUN_KIND } from "@/domain/authorization/scopes";

/**
 * Pure authorization checks. These functions are the single source of truth for
 * "may this authorization cover this action?", used by services, guards and tests.
 */

export function isAuthorizationActive(authorization: Authorization, nowIso: string): boolean {
  if (authorization.status !== "active") return false;
  if (authorization.expiresAt && authorization.expiresAt <= nowIso) return false;
  return true;
}

export function authorizationPermits(
  authorization: Authorization,
  action: AuthorizedAction,
): boolean {
  if (authorization.excludedActions.includes(action)) return false;
  return authorization.permittedActions.includes(action);
}

export function assertAuthorizationActive(authorization: Authorization, nowIso: string): void {
  if (authorization.status === "revoked") {
    throw new AuthorizationError("This authorization was revoked and can no longer be used.", {
      authorizationId: authorization.id,
    });
  }
  if (authorization.expiresAt && authorization.expiresAt <= nowIso) {
    throw new AuthorizationError("This authorization has expired.", {
      authorizationId: authorization.id,
      expiresAt: authorization.expiresAt,
    });
  }
  if (authorization.status !== "active") {
    throw new AuthorizationError("This authorization is not active.", {
      authorizationId: authorization.id,
      status: authorization.status,
    });
  }
}

export function assertActionGranted(
  authorization: Authorization,
  action: AuthorizedAction,
  nowIso: string,
): void {
  assertAuthorizationActive(authorization, nowIso);
  if (!authorizationPermits(authorization, action)) {
    throw new AuthorizationError(
      `Action “${action}” is not permitted by this ${authorization.scope} authorization.`,
      {
        authorizationId: authorization.id,
        action,
        permittedActions: authorization.permittedActions,
        excludedActions: authorization.excludedActions,
      },
    );
  }
}

export function missingAuthorizedActions(
  authorization: Authorization,
  actions: AuthorizedAction[],
): AuthorizedAction[] {
  return actions.filter((action) => !authorizationPermits(authorization, action));
}

export function scopeCoversRunKind(
  authorization: Authorization,
  runKind: AgentRunKind,
): boolean {
  return SCOPES_FOR_RUN_KIND[runKind].includes(authorization.scope);
}
