import Link from "next/link";
import { AGENT_ROLES } from "@/domain/types";
import { getForeman } from "@/services";
import { readNotice, type PageSearchParams } from "@/lib/params";
import { formatDateTime, titleCase } from "@/lib/format";
import {
  Badge,
  Callout,
  Disclosure,
  EmptyState,
  Notice,
  PageHeader,
  SectionCard,
  Stat,
} from "@/components/ui";
import {
  InlineInput,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from "@/components/fields";
import { registerAgentAction, setAgentEnabledAction } from "@/server/actions/agents";

export default async function AgentsPage({
  searchParams,
}: {
  searchParams: Promise<PageSearchParams>;
}) {
  const query = await searchParams;
  const notice = readNotice(query);
  const foreman = getForeman();
  const agents = foreman.agents.list();
  const providers = foreman.agents.providers();
  const providerLabels = new Map(providers.map((provider) => [provider.key, provider.label]));
  const agentNames = new Map(agents.map((agent) => [agent.id, agent.name]));
  const registryEvents = foreman.agents.registryEvents(30);

  return (
    <>
      <PageHeader
        eyebrow="Worker registry"
        title="Agents"
        description="Foreman coordinates abstract workers through a provider adapter. Registering an agent grants it nothing; every run is scoped by a human authorization."
        actions={
          <Link href="/activity" className="btn btn-ghost">
            Run history
          </Link>
        }
      />

      {notice ? <Notice tone={notice.tone}>{notice.message}</Notice> : null}

      <div className="stat-grid">
        <Stat label="Registered" value={agents.length} note="Available to every project" />
        <Stat label="Enabled" value={agents.filter((agent) => agent.enabled).length} />
        <Stat label="Providers" value={providers.length} note="Adapter implementations" />
        <Stat label="Registry events" value={registryEvents.length} note="Append-only configuration history" />
      </div>

      <div className="columns">
        <div className="stack">
          <SectionCard
            title="Registered agents"
            subtitle="Disabling an agent blocks new runs immediately. Existing run history is preserved."
          >
            {agents.length === 0 ? (
              <EmptyState title="No agents registered" />
            ) : (
              <div className="list">
                {agents.map((agent) => (
                  <div className="list-item" key={agent.id}>
                    <div className="row-between">
                      <div style={{ minWidth: 0 }}>
                        <div className="row">
                          <span className="list-title">{agent.name}</span>
                          <Badge tone={agent.enabled ? "ok" : "muted"}>
                            {agent.enabled ? "enabled" : "disabled"}
                          </Badge>
                          <Badge tone="neutral">{titleCase(agent.role)}</Badge>
                          <Badge tone={agent.providerKey === "mock" ? "warn" : "accent"}>
                            {providerLabels.get(agent.providerKey) ?? agent.providerKey}
                          </Badge>
                          <Badge tone="purple">{agent.trustLevel}</Badge>
                        </div>
                        {agent.description ? (
                          <p className="small muted" style={{ marginTop: 5 }}>
                            {agent.description}
                          </p>
                        ) : null}
                        <div className="row" style={{ marginTop: 6, gap: 4 }}>
                          {agent.capabilities.map((capability) => (
                            <span className="tag" key={capability}>
                              {capability}
                            </span>
                          ))}
                        </div>
                        <div className="list-meta">
                          <span>Registered {formatDateTime(agent.createdAt)}</span>
                          <span>· id {agent.id.slice(0, 8)}</span>
                        </div>
                      </div>
                      <form action={setAgentEnabledAction} className="row">
                        <input type="hidden" name="agentId" value={agent.id} />
                        <input type="hidden" name="enabled" value={agent.enabled ? "false" : "true"} />
                        <InlineInput
                          name="reason"
                          placeholder="Reason (required)"
                          required
                          width={190}
                        />
                        <SubmitButton small tone={agent.enabled ? "danger" : "default"}>
                          {agent.enabled ? "Disable" : "Enable"}
                        </SubmitButton>
                      </form>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Callout>
              Provider adapters declare which run kinds they can perform and whether Foreman can
              execute them. The MVP has no vendor SDK: manual work is executed outside Foreman, and
              simulated runs are clearly labelled test doubles.
            </Callout>
          </SectionCard>

          <SectionCard
            title="Providers"
            subtitle="The seam where a real coding agent, research worker or reviewer is added later."
          >
            <div className="list">
              {providers.map((provider) => (
                <div className="list-item" key={provider.key}>
                  <div className="row">
                    <span className="list-title">{provider.label}</span>
                    <span className="tag mono">{provider.key}</span>
                    <Badge tone={provider.simulated ? "warn" : "accent"}>
                      {provider.simulated ? "simulated" : "executes externally"}
                    </Badge>
                  </div>
                  <p className="small muted" style={{ marginTop: 4 }}>
                    {provider.description}
                  </p>
                  <div className="side-note" style={{ marginTop: 6 }}>
                    Supports every run kind in the MVP. A future adapter may restrict this and declare
                    required credentials — Foreman would still grant capabilities per run.
                  </div>
                </div>
              ))}
            </div>
            <div className="side-note" style={{ marginTop: 12 }}>
              To add a provider, implement the <span className="mono">AgentProvider</span> interface in{" "}
              <span className="mono">src/agents/providers.ts</span>. The core services do not import
              vendor SDKs and store no credentials.
            </div>
          </SectionCard>

          <SectionCard
            title="Registry history"
            subtitle="Global configuration is not project-scoped, so it has its own append-only history with the reason supplied."
            actions={<Badge>{registryEvents.length} events</Badge>}
          >
            {registryEvents.length === 0 ? (
              <EmptyState title="No registry changes recorded" />
            ) : (
              <div className="list">
                {registryEvents.map((event) => (
                  <div className="list-item" key={event.id}>
                    <div className="row">
                      <span className="mono small">{event.action}</span>
                      <span className="small strong">
                        {agentNames.get(event.agentId) ?? event.agentId.slice(0, 8)}
                      </span>
                      <span className="faint small">{formatDateTime(event.createdAt)}</span>
                    </div>
                    {event.reason ? <p className="small muted">{event.reason}</p> : null}
                    <div className="list-meta">
                      <span>{event.actorType}</span>
                      <span>· {event.actorId}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>

        <div className="stack">
          <SectionCard title="Register an agent" subtitle="A registry entry, not a permission grant.">
            <form action={registerAgentAction} className="form-grid">
              <TextField label="Name" name="name" required span />
              <SelectField
                label="Role"
                name="role"
                defaultValue="coding"
                options={AGENT_ROLES.map((role) => ({ value: role, label: titleCase(role) }))}
              />
              <SelectField
                label="Provider"
                name="providerKey"
                defaultValue="manual"
                options={providers.map((provider) => ({
                  value: provider.key,
                  label: `${provider.label}${provider.simulated ? " — test double" : ""}`,
                }))}
              />
              <SelectField
                label="Trust level"
                name="trustLevel"
                defaultValue="standard"
                options={[
                  { value: "restricted", label: "Restricted" },
                  { value: "standard", label: "Standard" },
                  { value: "elevated", label: "Elevated" },
                ]}
                hint="Advisory metadata for humans; it does not widen any authorization."
              />
              <TextField
                label="Capabilities (comma separated)"
                name="capabilities"
                placeholder="TypeScript, tests, documentation"
                span
              />
              <TextAreaField label="Description" name="description" rows={3} />
              <div className="span-2">
                <SubmitButton>Register agent</SubmitButton>
              </div>
            </form>
            <div className="side-note" style={{ marginTop: 12 }}>
              No API keys or tokens are collected here. When a real provider is integrated, its
              credentials belong in server-side configuration and must never enter prompts, logs or
              project memory.
            </div>
          </SectionCard>

          <SectionCard title="The trust boundary" subtitle="Least privilege is enforced per run.">
            <div className="stack-sm small muted">
              <div>Foreman prepares a focused package from project memory, never the whole history.</div>
              <div>The package is snapshotted before dispatch and cannot be silently rewritten.</div>
              <div>Reported actions are compared with the granted scope; mismatches raise blocking flags.</div>
              <div>Agent claims are stored as claims. Verification is recorded separately.</div>
              <div>Only the human owner accepts work.</div>
            </div>
            <hr className="hr" />
            <div className="side-note">
              Registration, enable and disable changes are written to the global registry history with
              the actor and reason. They are not project-scoped because an agent can serve every project.
            </div>
          </SectionCard>
        </div>
      </div>
    </>
  );
}
