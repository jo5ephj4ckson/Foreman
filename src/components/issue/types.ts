import type { AgentRun, IssueState, TaskPackage } from "@/domain/types";

export interface TransitionView {
  id: string;
  label: string;
  guidance: string;
  to: IssueState;
  tone: "advance" | "decision" | "exception" | "close";
  requiresReason: boolean;
  allowed: boolean;
  blockers: string[];
}

export interface RunView {
  run: AgentRun;
  agentName: string;
  taskPackage: TaskPackage | null;
}
