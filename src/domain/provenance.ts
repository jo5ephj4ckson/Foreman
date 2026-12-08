import type { Actor, ActorType, Provenance } from "@/domain/types";
import { ProvenanceError, ValidationError } from "@/domain/errors";

/**
 * Provenance rules: what an actor is allowed to claim about a statement.
 *
 * The point is to make it impossible for an agent's inference to be stored (or
 * displayed) as established human knowledge. Promotion to `verified` is a
 * separate, human action with an evidence reference.
 */

export const PROVENANCE_BY_ACTOR: Record<ActorType, Provenance[]> = {
  human: ["human_provided", "observed", "verified"],
  agent: ["agent_discovered", "agent_inferred"],
  system: ["observed", "unverified"],
  tool: ["observed"],
};

export function assertProvenanceAllowed(actor: Actor, provenance: Provenance): void {
  const allowed = PROVENANCE_BY_ACTOR[actor.type];
  if (!allowed.includes(provenance)) {
    throw new ProvenanceError(
      `A ${actor.type} actor cannot store information with provenance “${provenance}”. Allowed: ${allowed.join(
        ", ",
      )}.`,
      { actorType: actor.type, provenance, allowed },
    );
  }
}

export function assertVerificationProvenance(provenance: Provenance, verificationId: string | null): void {
  if (provenance === "verified" && !verificationId) {
    throw new ProvenanceError(
      "“verified” provenance requires a verification reference. Record the verification first.",
    );
  }
}

export function assertProvenanceProvided(value: string | undefined): asserts value is Provenance {
  if (!value) throw new ValidationError("Provenance is required.");
}
