import type { FailedApproach, ProjectConstraint } from "@/domain/types";

/**
 * Deterministic, deliberately simple detectors for contradictions.
 *
 * These are advisory heuristics, not authorities. They surface candidates for a
 * human to judge; they never block work, never modify stored knowledge and never
 * decide that a constraint was violated. Deterministic checks that *can* be
 * decided (scope exceeded, claim vs verification) live in the services and are
 * recorded as blocking flags.
 */

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "must", "should", "will",
  "not", "never", "can", "may", "all", "any", "are", "was", "were", "has", "have",
  "into", "than", "then", "when", "where", "which", "while", "also", "only", "our",
  "its", "their", "they", "them", "you", "your", "use", "using", "used",
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s_-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

export function jaccardSimilarity(left: string, right: string): number {
  const a = new Set(tokenize(left));
  const b = new Set(tokenize(right));
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface FailedApproachMatch {
  failure: FailedApproach;
  score: number;
}

export function detectFailedApproachSimilarity(
  proposal: string,
  failures: FailedApproach[],
  threshold = 0.35,
): FailedApproachMatch[] {
  return failures
    .map((failure) => ({
      failure,
      score: jaccardSimilarity(proposal, `${failure.approach} ${failure.whyFailed}`),
    }))
    .filter((match) => match.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

export interface ConstraintTension {
  constraint: ProjectConstraint;
  score: number;
  reason: string;
}

export function detectConstraintTension(
  proposal: string,
  constraints: ProjectConstraint[],
  threshold = 0.5,
): ConstraintTension[] {
  const proposalTokens = new Set(tokenize(proposal));
  const tensions: ConstraintTension[] = [];

  for (const constraint of constraints) {
    if (constraint.status !== "active") continue;
    const constraintTokens = tokenize(constraint.statement);
    if (constraintTokens.length < 2) continue;
    const overlapping = constraintTokens.filter((token) => proposalTokens.has(token));
    const coverage = overlapping.length / constraintTokens.length;
    if (coverage < threshold) continue;

    const text = proposal.toLowerCase();
    const tensionVerbs = ["allow", "enable", "bypass", "disable", "remove", "replace", "loosen", "ignore", "skip", "override"];
    const verb = tensionVerbs.find((candidate) => text.includes(candidate));
    if (!verb) continue;

    tensions.push({
      constraint,
      score: Number(coverage.toFixed(2)),
      reason: `The proposal mentions “${verb}” together with ${overlapping.join(", ")} from the constraint.`,
    });
  }

  return tensions.sort((a, b) => b.score - a.score).slice(0, 3);
}
