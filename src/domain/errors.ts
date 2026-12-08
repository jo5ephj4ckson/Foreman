/**
 * Typed domain errors. Every rule violation raises one of these; the UI turns
 * them into a visible notice instead of silently swallowing them.
 */

export type DomainErrorCode =
  | "VALIDATION"
  | "NOT_FOUND"
  | "PROJECT_SCOPE"
  | "AUTHORIZATION"
  | "INVALID_TRANSITION"
  | "PROVENANCE"
  | "CONFLICT"
  | "IMMUTABLE";

export class DomainError extends Error {
  readonly code: DomainErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: DomainErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("VALIDATION", message, details);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("NOT_FOUND", message, details);
    this.name = "NotFoundError";
  }
}

/** Raised when an entity from another project is referenced. */
export class ProjectScopeError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("PROJECT_SCOPE", message, details);
    this.name = "ProjectScopeError";
  }
}

/** Raised when the requested action is not inside the granted authorization. */
export class AuthorizationError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("AUTHORIZATION", message, details);
    this.name = "AuthorizationError";
  }
}

/** Raised when a workflow transition is refused by the state machine or a guard. */
export class InvalidTransitionError extends DomainError {
  readonly blockers: string[];

  constructor(message: string, blockers: string[] = [], details?: Record<string, unknown>) {
    super("INVALID_TRANSITION", message, { ...details, blockers });
    this.name = "InvalidTransitionError";
    this.blockers = blockers;
  }
}

/** Raised when provenance rules are violated, e.g. an agent asserting verified truth. */
export class ProvenanceError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("PROVENANCE", message, details);
    this.name = "ProvenanceError";
  }
}

export class ConflictError extends DomainError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("CONFLICT", message, details);
    this.name = "ConflictError";
  }
}

export function isDomainError(error: unknown): error is DomainError {
  return error instanceof DomainError;
}

export function describeError(error: unknown): string {
  if (isDomainError(error)) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}
