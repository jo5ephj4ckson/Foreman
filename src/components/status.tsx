import type {
  ContradictionFlag,
  DecisionStatus,
  IssueState,
  Provenance,
  VerificationResult,
} from "@/domain/types";
import { PROVENANCE_LABELS } from "@/domain/types";
import { STATE_LABELS } from "@/domain/workflow/states";
import { Badge, type Tone } from "@/components/ui";

const STATE_TONES: Record<IssueState, Tone> = {
  CAPTURED: "neutral",
  NEEDS_INVESTIGATION: "warn",
  INVESTIGATING: "info",
  FINDINGS_READY: "info",
  AWAITING_DECISION: "purple",
  AUTHORIZED: "accent",
  IMPLEMENTING: "info",
  AWAITING_VERIFICATION: "warn",
  VERIFIED: "ok",
  ACCEPTED: "ok",
  BLOCKED: "danger",
  FAILED: "danger",
  REJECTED: "muted",
  CANCELLED: "muted",
  REOPENED: "warn",
};

export function StatusBadge({ state, large = false }: { state: IssueState; large?: boolean }) {
  return (
    <Badge tone={STATE_TONES[state]} large={large} title={STATE_LABELS[state]}>
      {STATE_LABELS[state]}
    </Badge>
  );
}

const PROVENANCE_TONES: Record<Provenance, Tone> = {
  human_provided: "ok",
  observed: "info",
  agent_discovered: "accent",
  agent_inferred: "warn",
  verified: "ok",
  unverified: "muted",
  superseded: "muted",
};

export function ProvenanceBadge({
  provenance,
  large = false,
}: {
  provenance: Provenance;
  large?: boolean;
}) {
  return (
    <Badge
      tone={PROVENANCE_TONES[provenance]}
      large={large}
      title={
        provenance === "agent_inferred"
          ? "Agent inference — not an established project fact"
          : PROVENANCE_LABELS[provenance]
      }
    >
      {PROVENANCE_LABELS[provenance]}
    </Badge>
  );
}

const DECISION_TONES: Record<DecisionStatus, Tone> = {
  proposed: "warn",
  accepted: "ok",
  rejected: "danger",
  superseded: "muted",
};

export function DecisionStatusBadge({ status }: { status: DecisionStatus }) {
  return <Badge tone={DECISION_TONES[status]}>{status}</Badge>;
}

export function VerificationResultBadge({ result }: { result: VerificationResult }) {
  const tone: Tone = result === "passed" ? "ok" : result === "failed" ? "danger" : "warn";
  return <Badge tone={tone}>{result}</Badge>;
}

export function FlagBadge({ flag }: { flag: ContradictionFlag }) {
  return (
    <Badge tone={flag.severity === "blocking" ? "danger" : "warn"}>
      {flag.severity} · {flag.kind.replace(/_/g, " ")}
    </Badge>
  );
}

export function RunStatusBadge({ status, simulated }: { status: string; simulated: boolean }) {
  const tone: Tone =
    status === "result_recorded"
      ? "ok"
      : status === "dispatched"
        ? "accent"
        : status === "failed"
          ? "danger"
          : status === "cancelled"
            ? "muted"
            : "neutral";
  return (
    <span className="row" style={{ gap: 6 }}>
      <Badge tone={tone}>{status.replace(/_/g, " ")}</Badge>
      {simulated ? (
        <Badge tone="warn" title="Test double: not evidence of real work">
          simulated
        </Badge>
      ) : null}
    </span>
  );
}

export function ClaimBadge({ claim }: { claim: string | null }) {
  if (!claim) return <Badge tone="muted">no claim</Badge>;
  const tone: Tone = claim === "succeeded" ? "info" : claim === "failed" ? "danger" : "warn";
  return <Badge tone={tone}>agent claim: {claim}</Badge>;
}
