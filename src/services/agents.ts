import { newId } from "@/domain/id";
import { AGENT_ROLES, type Actor, type Agent, type AgentRole } from "@/domain/types";
import { ConflictError, NotFoundError, ValidationError } from "@/domain/errors";
import { getProvider, listProviders } from "@/agents/providers";
import { toAgent, type AgentRow } from "@/db/mappers";
import {
  limitOf,
  optionalText,
  requireEnum,
  requireHuman,
  requireText,
  stringList,
  type ServiceContext,
} from "@/services/context";

const TRUST_LEVELS = ["restricted", "standard", "elevated"] as const;

export interface AgentRegistryEvent {
  id: string;
  actorType: string;
  actorId: string;
  agentId: string;
  action: string;
  reason: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

/**
 * Registry of AI workers. Agents are global configuration (they can be used by
 * any project), while each run is project-scoped. Registering an agent does not
 * grant it anything: capabilities are granted per run through authorizations.
 */
export class AgentsService {
  constructor(private readonly ctx: ServiceContext) {}

  register(
    actor: Actor,
    input: {
      name: string;
      role: AgentRole;
      providerKey: string;
      description?: string | null;
      capabilities?: string[];
      trustLevel?: Agent["trustLevel"];
    },
  ): Agent {
    requireHuman(actor, "Registering an agent");
    const name = requireText(input.name, "Agent name", { min: 2, max: 120 });
    const role = requireEnum(input.role, AGENT_ROLES, "Agent role");
    const provider = getProvider(input.providerKey);
    if (!provider) {
      throw new ValidationError(
        `Unknown provider “${input.providerKey}”. Available providers: ${listProviders()
          .map((candidate) => candidate.key)
          .join(", ")}.`,
      );
    }
    const description = optionalText(input.description, "Agent description", 1000);
    const trustLevel = input.trustLevel ?? "standard";
    requireEnum(trustLevel, TRUST_LEVELS, "Trust level");
    const existing = this.ctx.db
      .prepare("SELECT id FROM agents WHERE name = ?")
      .get<{ id: string }>(name);
    if (existing) throw new ConflictError(`An agent named “${name}” already exists.`);

    const id = newId();
    const now = this.ctx.now();

    return this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(
          `INSERT INTO agents (
            id, name, role, provider_key, description, capabilities, enabled,
            trust_level, config, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, '{}', ?)`,
        )
        .run(
          id,
          name,
          role,
          provider.key,
          description ?? provider.description,
          JSON.stringify(stringList(input.capabilities)),
          trustLevel,
          now,
        );
      this.recordRegistryEvent(actor, id, "agent.registered", null, {
        name,
        role,
        providerKey: provider.key,
        trustLevel,
      });
      return this.get(id);
    });
  }

  get(agentId: string): Agent {
    const row = this.ctx.db.prepare("SELECT * FROM agents WHERE id = ?").get<AgentRow>(agentId);
    if (!row) throw new NotFoundError(`Agent ${agentId} was not found.`);
    return toAgent(row);
  }

  find(agentId: string): Agent | null {
    const row = this.ctx.db.prepare("SELECT * FROM agents WHERE id = ?").get<AgentRow>(agentId);
    return row ? toAgent(row) : null;
  }

  list(options: { includeDisabled?: boolean } = {}): Agent[] {
    const includeDisabled = options.includeDisabled ?? true;
    const sql = includeDisabled
      ? "SELECT * FROM agents ORDER BY created_at ASC LIMIT ?"
      : "SELECT * FROM agents WHERE enabled = 1 ORDER BY created_at ASC LIMIT ?";
    return this.ctx.db.prepare(sql).all<AgentRow>(limitOf(undefined, 200, 500)).map(toAgent);
  }

  setEnabled(actor: Actor, agentId: string, enabled: boolean, reason: string): Agent {
    requireHuman(actor, "Enabling or disabling an agent");
    const agent = this.get(agentId);
    if (agent.enabled === enabled) throw new ConflictError(`Agent is already ${enabled ? "enabled" : "disabled"}.`);
    const note = requireText(reason, "Reason", { min: 5, max: 1000 });
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare("UPDATE agents SET enabled = ? WHERE id = ?")
        .run(enabled ? 1 : 0, agentId);
      this.recordRegistryEvent(
        actor,
        agentId,
        enabled ? "agent.enabled" : "agent.disabled",
        note,
        { agentName: agent.name },
      );
    });
    return this.get(agentId);
  }

  /** Append-only global registry history. Not project-scoped by design. */
  registryEvents(limit = 50): AgentRegistryEvent[] {
    const rows = this.ctx.db
      .prepare("SELECT * FROM agent_registry_events ORDER BY created_at DESC, rowid DESC LIMIT ?")
      .all<{
        id: string;
        actor_type: string;
        actor_id: string;
        agent_id: string;
        action: string;
        reason: string | null;
        details: string | null;
        created_at: string;
      }>(limitOf(limit, 50, 200));
    return rows.map((row) => ({
      id: row.id,
      actorType: row.actor_type,
      actorId: row.actor_id,
      agentId: row.agent_id,
      action: row.action,
      reason: row.reason,
      details: row.details ? (JSON.parse(row.details) as Record<string, unknown>) : null,
      createdAt: row.created_at,
    }));
  }

  private recordRegistryEvent(
    actor: Actor,
    agentId: string,
    action: string,
    reason: string | null,
    details: Record<string, unknown>,
  ): void {
    this.ctx.db
      .prepare(
        `INSERT INTO agent_registry_events (
          id, actor_type, actor_id, agent_id, action, reason, details, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId(),
        actor.type,
        actor.id,
        agentId,
        action,
        reason,
        JSON.stringify(details),
        this.ctx.now(),
      );
  }

  /**
   * Idempotently registers the two built-in providers so a fresh install is
   * usable immediately. Manual is real (human-executed); simulated is a test
   * double and is marked as such everywhere it is shown.
   */
  ensureBuiltIns(): Agent[] {
    const created: Agent[] = [];
    const definitions = [
      {
        name: "Manual Agent",
        role: "general" as AgentRole,
        providerKey: "manual",
        description:
          "Human-operated worker. Foreman produces the exact instructions and context; the operator runs them in any external tool and records the result.",
        capabilities: ["human executed", "any run kind", "no provider credentials"],
      },
      {
        name: "Simulated Agent",
        role: "general" as AgentRole,
        providerKey: "mock",
        description:
          "Deterministic test double used by automated tests and demos. Its runs are marked simulated and cannot provide real verification.",
        capabilities: ["simulation only", "no model calls", "not evidence"],
      },
    ];

    for (const definition of definitions) {
      const existing = this.ctx.db
        .prepare("SELECT id FROM agents WHERE provider_key = ? LIMIT 1")
        .get<{ id: string }>(definition.providerKey);
      if (existing) continue;
      const id = newId();
      this.ctx.db
        .prepare(
          `INSERT INTO agents (
            id, name, role, provider_key, description, capabilities, enabled,
            trust_level, config, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, 'standard', '{}', ?)`,
        )
        .run(
          id,
          definition.name,
          definition.role,
          definition.providerKey,
          definition.description,
          JSON.stringify(definition.capabilities),
          this.ctx.now(),
        );
      created.push(this.get(id));
    }

    return created;
  }

  providers() {
    return listProviders();
  }
}
