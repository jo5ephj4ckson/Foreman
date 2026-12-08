import { migrateDatabase, openDatabase, schemaVersion, type ForemanDatabase } from "@/db/database";
import type { Actor, Issue, Project } from "@/domain/types";
import { createContext } from "@/services/context";
import { ProjectsService } from "@/services/projects";
import { IssuesService } from "@/services/issues";
import { ObservationsService } from "@/services/observations";
import { KnowledgeService } from "@/services/knowledge";
import { DecisionsService } from "@/services/decisions";
import { AuthorizationsService } from "@/services/authorizations";
import { AgentsService } from "@/services/agents";
import { FindingsService } from "@/services/findings";
import { AgentRunsService } from "@/services/runs";
import { ImplementationsService } from "@/services/implementations";
import { VerificationsService } from "@/services/verifications";
import { FailedApproachesService } from "@/services/failures";
import { ContradictionsService } from "@/services/contradictions";
import { HumanTasksService } from "@/services/humanTasks";
import { ArtifactsService } from "@/services/artifacts";
import { AuditService } from "@/services/audit";
import { DashboardService } from "@/services/dashboard";

export interface CreateForemanOptions {
  /** Existing database handle (e.g. an in-memory database in tests). */
  db?: ForemanDatabase;
  /** Path for a new handle when `db` is not supplied. */
  databasePath?: string;
  /** Injectable clock, used by tests for expiry rules. */
  clock?: () => Date;
  /** Set false to skip migrations (tests that migrate explicitly). */
  runMigrations?: boolean;
}

export interface Foreman {
  db: ForemanDatabase;
  databasePath: string;
  appliedMigrations: number[];
  schemaVersion: number;
  projects: ProjectsService;
  issues: IssuesService;
  observations: ObservationsService;
  knowledge: KnowledgeService;
  decisions: DecisionsService;
  authorizations: AuthorizationsService;
  agents: AgentsService;
  findings: FindingsService;
  runs: AgentRunsService;
  implementations: ImplementationsService;
  verifications: VerificationsService;
  failures: FailedApproachesService;
  contradictions: ContradictionsService;
  humanTasks: HumanTasksService;
  artifacts: ArtifactsService;
  audit: AuditService;
  dashboard: DashboardService;
  close(): void;
}

/**
 * Composition root. Services share one database handle and clock; the UI and
 * tests receive exactly the same service graph.
 */
export function createForeman(options: CreateForemanOptions = {}): Foreman {
  const clock = options.clock ?? (() => new Date());
  const db = options.db ?? openDatabase(options.databasePath);
  const appliedMigrations =
    options.runMigrations === false ? [] : migrateDatabase(db, () => clock().toISOString());
  const ctx = createContext(db, clock);

  const projects = new ProjectsService(ctx);
  const issues = new IssuesService(ctx);
  const observations = new ObservationsService(ctx, issues);
  const knowledge = new KnowledgeService(ctx);
  const decisions = new DecisionsService(ctx);
  const authorizations = new AuthorizationsService(ctx);
  const agents = new AgentsService(ctx);
  const findings = new FindingsService(ctx);
  const runs = new AgentRunsService(ctx, agents, findings);
  const implementations = new ImplementationsService(ctx);
  const verifications = new VerificationsService(ctx);
  const failures = new FailedApproachesService(ctx);
  const contradictions = new ContradictionsService(ctx);
  const humanTasks = new HumanTasksService(ctx);
  const artifacts = new ArtifactsService(ctx);
  const audit = new AuditService(ctx);
  const dashboard = new DashboardService(ctx);

  agents.ensureBuiltIns();

  return {
    db,
    databasePath: db.filePath,
    appliedMigrations,
    schemaVersion: schemaVersion(db),
    projects,
    issues,
    observations,
    knowledge,
    decisions,
    authorizations,
    agents,
    findings,
    runs,
    implementations,
    verifications,
    failures,
    contradictions,
    humanTasks,
    artifacts,
    audit,
    dashboard,
    close: () => db.close(),
  };
}

/**
 * Process-wide instance for the Next.js server. Cached on globalThis so hot
 * reloads do not open a new SQLite handle on every edit.
 */
type ForemanGlobal = typeof globalThis & { __foremanInstance?: Foreman };

export function getForeman(): Foreman {
  const globalScope = globalThis as ForemanGlobal;
  if (!globalScope.__foremanInstance) {
    globalScope.__foremanInstance = createForeman();
  }
  return globalScope.__foremanInstance;
}

/** Resolves the display identity recorded as the human operator. */
export function ownerActor(): Actor {
  return {
    type: "human",
    id: "owner",
    label: process.env.FOREMAN_OWNER_NAME?.trim() || "Project Owner",
  };
}

export type { Project, Issue };
