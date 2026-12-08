import { newId } from "@/domain/id";
import {
  INTERPRETATION_STATUSES,
  ISSUE_KINDS,
  OBSERVATION_SOURCES,
  SEVERITIES,
  type Actor,
  type Observation,
  type ObservationInterpretation,
  type ObservationSource,
  type Provenance,
} from "@/domain/types";
import { AuthorizationError, ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { toInterpretation, toObservation, type InterpretationRow, type ObservationRow } from "@/db/mappers";
import {
  limitOf,
  optionalEnum,
  optionalText,
  recordActivity,
  requireHuman,
  requireProject,
  requireText,
  requireVerbatimText,
  type ServiceContext,
} from "@/services/context";
import type { IssuesService } from "@/services/issues";
import type { Issue } from "@/domain/types";
import type { Confidence } from "@/domain/types";

export interface InterpretObservationInput {
  observationId: string;
  summary: string;
  observedBehavior?: string | null;
  expectedBehavior?: string | null;
  knownExceptions?: string | null;
  requiredInvestigation?: string | null;
  assumptions?: string[];
  provenance?: Provenance;
  model?: string | null;
  confidence?: Confidence | null;
}

export interface ConvertObservationInput {
  observationId: string;
  title: string;
  issueKind?: (typeof ISSUE_KINDS)[number];
  severity?: (typeof SEVERITIES)[number];
  problemStatement?: string | null;
  expectedBehavior?: string | null;
  knownExceptions?: string | null;
  requiredInvestigation?: string | null;
  interpretationId?: string | null;
  requiresHumanVerification?: boolean;
}

function requireStructuredText(value: unknown, field: string, max = 5000): string | null {
  return optionalText(value, field, max);
}

export class ObservationsService {
  constructor(
    private readonly ctx: ServiceContext,
    private readonly issues: IssuesService,
  ) {}

  /**
   * Captures the human's own wording verbatim. The service never rewrites it and
   * the database rejects updates to it.
   */
  capture(
    actor: Actor,
    input: { projectId: string; rawText: string; sourceChannel?: ObservationSource },
  ): Observation {
    requireHuman(actor, "Capturing an observation");
    requireProject(this.ctx, input.projectId);
    const rawText = requireVerbatimText(input.rawText, "Observation text", { min: 3, max: 20000 });
    const sourceChannel = input.sourceChannel ?? "ui";
    requireEnumSafe(sourceChannel, OBSERVATION_SOURCES, "Observation source");

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO observations (
            id, project_id, raw_text, captured_by_type, captured_by_id, captured_at,
            source_channel, status, issue_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'captured', NULL, ?)`,
        )
        .run(id, input.projectId, rawText, actor.type, actor.id, now, sourceChannel, now);

      const observation = this.get(id);
      recordActivity(this.ctx, {
        projectId: input.projectId,
        actor,
        action: "observation.captured",
        summary: `Observation captured verbatim: “${preview(rawText)}”`,
        entityType: "observation",
        entityId: id,
        after: { rawTextLength: rawText.length, sourceChannel, observationId: id },
      });
      return observation;
    });
  }

  get(observationId: string): Observation {
    const row = this.ctx.db
      .prepare("SELECT * FROM observations WHERE id = ?")
      .get<ObservationRow>(observationId);
    if (!row) throw new NotFoundError(`Observation ${observationId} was not found.`);
    return toObservation(row);
  }

  list(projectId: string, options: { status?: Observation["status"]; limit?: number } = {}): Observation[] {
    requireProject(this.ctx, projectId);
    if (options.status) {
      return this.ctx.db
        .prepare("SELECT * FROM observations WHERE project_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?")
        .all<ObservationRow>(projectId, options.status, limitOf(options.limit, 100, 500))
        .map(toObservation);
    }
    return this.ctx.db
      .prepare("SELECT * FROM observations WHERE project_id = ? ORDER BY created_at DESC LIMIT ?")
      .all<ObservationRow>(projectId, limitOf(options.limit, 100, 500))
      .map(toObservation);
  }

  interpretations(observationId: string): ObservationInterpretation[] {
    this.get(observationId);
    return this.ctx.db
      .prepare("SELECT * FROM observation_interpretations WHERE observation_id = ? ORDER BY created_at DESC")
      .all<InterpretationRow>(observationId)
      .map(toInterpretation);
  }

  currentInterpretation(observationId: string): ObservationInterpretation | null {
    const row = this.ctx.db
      .prepare(
        "SELECT * FROM observation_interpretations WHERE observation_id = ? AND is_current = 1 ORDER BY created_at DESC LIMIT 1",
      )
      .get<InterpretationRow>(observationId);
    return row ? toInterpretation(row) : null;
  }

  /**
   * Stores a structured reading separately from the raw observation.
   * Superseding a human-confirmed reading is a human action; an agent cannot
   * quietly overwrite confirmed human wording with its own interpretation.
   */
  interpret(actor: Actor, input: InterpretObservationInput): ObservationInterpretation {
    const observation = this.get(input.observationId);
    if (observation.status === "discarded") throw new ConflictError("Observation was discarded.");
    const summary = requireText(input.summary, "Interpretation summary", { min: 5, max: 5000 });
    const provenance: Provenance =
      actor.type === "agent" ? "agent_inferred" : input.provenance ?? "human_provided";
    if (actor.type === "agent" && input.provenance && input.provenance !== "agent_inferred") {
      throw new ValidationError(
        "An agent interpretation is an inference and must be recorded with agent_inferred provenance.",
      );
    }
    if (provenance !== "human_provided" && provenance !== "agent_inferred") {
      throw new ValidationError("Interpretations are either human-provided or agent-inferred.");
    }

    const current = this.currentInterpretation(observation.id);
    if (current && current.status === "confirmed" && actor.type !== "human") {
      throw new AuthorizationError(
        "An agent cannot replace a human-confirmed interpretation. Ask the owner to correct it.",
      );
    }

    const id = newId();
    const now = this.ctx.now();
    const assumptions = (input.assumptions ?? []).map((assumption) => assumption.trim()).filter(Boolean);

    return this.ctx.db.transaction(() => {
      if (current) {
        this.ctx.db
          .prepare(
            "UPDATE observation_interpretations SET is_current = 0, status = CASE WHEN status = 'confirmed' THEN 'superseded' ELSE 'superseded' END WHERE id = ?",
          )
          .run(current.id);
      }

      this.ctx.db
        .prepare(
          `INSERT INTO observation_interpretations (
            id, observation_id, project_id, summary, observed_behavior, expected_behavior,
            known_exceptions, required_investigation, assumptions, provenance, author_type,
            author_id, model, is_current, status, supersedes_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'proposed', ?, ?)`,
        )
        .run(
          id,
          observation.id,
          observation.projectId,
          summary,
          requireStructuredText(input.observedBehavior, "Observed behavior"),
          requireStructuredText(input.expectedBehavior, "Expected behavior"),
          requireStructuredText(input.knownExceptions, "Known exceptions"),
          requireStructuredText(input.requiredInvestigation, "Required investigation"),
          JSON.stringify(assumptions),
          provenance,
          actor.type,
          actor.id,
          input.model ?? null,
          current?.id ?? null,
          now,
        );

      recordActivity(this.ctx, {
        projectId: observation.projectId,
        actor,
        action: "observation.interpreted",
        summary: `Observation interpreted by ${actor.type} (${provenance}): ${preview(summary)}`,
        entityType: "observation_interpretation",
        entityId: id,
        before: current ? { interpretationId: current.id, status: current.status } : undefined,
        after: { interpretationId: id, provenance, assumptions },
      });

      return this.getInterpretation(id);
    });
  }

  confirmInterpretation(actor: Actor, interpretationId: string): ObservationInterpretation {
    requireHuman(actor, "Confirming an interpretation");
    const interpretation = this.getInterpretation(interpretationId);
    if (!interpretation.isCurrent) throw new ConflictError("Only the current interpretation can be confirmed.");
    if (interpretation.status !== "proposed") {
      throw new ConflictError(`A ${interpretation.status} interpretation cannot be confirmed.`);
    }
    if (interpretation.authorType !== "human" && interpretation.provenance === "agent_inferred") {
      // Explicitly allowed: the human is confirming the AI reading, which is a
      // separate record and does not rewrite the original wording.
    }

    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE observation_interpretations SET status = 'confirmed' WHERE id = ?")
        .run(interpretationId);
      recordActivity(this.ctx, {
        projectId: interpretation.projectId,
        actor,
        action: "observation.interpretation_confirmed",
        summary: `Human confirmed the ${interpretation.provenance} interpretation of the observation.`,
        entityType: "observation_interpretation",
        entityId: interpretationId,
        before: { status: interpretation.status },
        after: { status: "confirmed" },
      });
    });

    return this.getInterpretation(interpretationId);
  }

  rejectInterpretation(actor: Actor, interpretationId: string, reason: string): ObservationInterpretation {
    requireHuman(actor, "Rejecting an interpretation");
    const interpretation = this.getInterpretation(interpretationId);
    if (interpretation.status === "rejected") throw new ConflictError("Interpretation is already rejected.");
    const note = requireText(reason, "Rejection reason", { min: 3, max: 1000 });

    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          "UPDATE observation_interpretations SET status = 'rejected', is_current = 0 WHERE id = ?",
        )
        .run(interpretationId);
      recordActivity(this.ctx, {
        projectId: interpretation.projectId,
        actor,
        action: "observation.interpretation_rejected",
        summary: `Human rejected the ${interpretation.provenance} interpretation: ${note}`,
        entityType: "observation_interpretation",
        entityId: interpretationId,
        before: { status: interpretation.status },
        after: { status: "rejected" },
        metadata: { reason: note },
      });
    });

    return this.getInterpretation(interpretationId);
  }

  /**
   * Converts an observation into a structured issue. The raw wording remains on
   * the observation forever; the issue links back to it.
   */
  convertToIssue(
    actor: Actor,
    input: ConvertObservationInput,
  ): { issue: Issue; observation: Observation; interpretation: ObservationInterpretation | null } {
    requireHuman(actor, "Converting an observation into an issue");
    const observation = this.get(input.observationId);
    if (observation.status === "linked" || observation.issueId) {
      throw new ConflictError("This observation is already linked to an issue.");
    }
    if (observation.status === "discarded") throw new ConflictError("Observation was discarded.");

    const interpretation = input.interpretationId
      ? this.getInterpretation(input.interpretationId)
      : this.currentInterpretation(observation.id);

    if (interpretation && interpretation.observationId !== observation.id) {
      throw new ValidationError("That interpretation belongs to a different observation.");
    }

    const explicitStatement = requireStructuredText(input.problemStatement, "Problem statement");
    if (!explicitStatement) {
      if (!interpretation) {
        throw new ValidationError(
          "No structured problem statement was supplied. Either interpret the observation first or enter the structured statement yourself.",
        );
      }
      if (interpretation.status !== "confirmed") {
        throw new ValidationError(
          "The interpretation has not been confirmed by a human. Confirm it, correct it, or supply the structured statement yourself.",
        );
      }
    }

    const now = this.ctx.now();
    return this.ctx.db.transaction(() => {
      const issue = this.issues.create(actor, {
        projectId: observation.projectId,
        observationId: observation.id,
        title: requireText(input.title, "Issue title", { min: 5, max: 200 }),
        problemStatement: explicitStatement ?? interpretation!.summary,
        issueKind: optionalEnum(input.issueKind, ISSUE_KINDS, "Issue kind") ?? undefined,
        severity: optionalEnum(input.severity, SEVERITIES, "Severity") ?? undefined,
        expectedBehavior:
          requireStructuredText(input.expectedBehavior, "Expected behavior") ??
          interpretation?.expectedBehavior ??
          null,
        knownExceptions:
          requireStructuredText(input.knownExceptions, "Known exceptions") ??
          interpretation?.knownExceptions ??
          null,
        requiredInvestigation:
          requireStructuredText(input.requiredInvestigation, "Required investigation") ??
          interpretation?.requiredInvestigation ??
          null,
        requiresHumanVerification: input.requiresHumanVerification,
        createdFromInterpretationId: interpretation?.id ?? null,
      });

      this.ctx.db
        .prepare("UPDATE observations SET status = 'linked', issue_id = ? WHERE id = ?")
        .run(issue.id, observation.id);

      recordActivity(this.ctx, {
        projectId: observation.projectId,
        issueId: issue.id,
        actor,
        action: "observation.converted",
        summary: `Observation converted into issue “${issue.title}”. Original wording preserved.`,
        entityType: "issue",
        entityId: issue.id,
        after: {
          issueId: issue.id,
          observationId: observation.id,
          interpretationId: interpretation?.id ?? null,
          interpretationStatus: interpretation?.status ?? null,
          usedExplicitStatement: Boolean(explicitStatement),
          convertedAt: now,
        },
      });

      return { issue, observation: this.get(observation.id), interpretation };
    });
  }

  getInterpretation(interpretationId: string): ObservationInterpretation {
    const row = this.ctx.db
      .prepare("SELECT * FROM observation_interpretations WHERE id = ?")
      .get<InterpretationRow>(interpretationId);
    if (!row) throw new NotFoundError(`Interpretation ${interpretationId} was not found.`);
    return toInterpretation(row);
  }

  statuses(): readonly string[] {
    return INTERPRETATION_STATUSES;
  }
}

function preview(text: string): string {
  return text.length <= 120 ? text : `${text.slice(0, 117)}…`;
}

function requireEnumSafe<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(", ")}.`);
  }
  return value as T;
}
