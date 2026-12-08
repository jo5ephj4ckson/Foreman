import type { ReactNode } from "react";

/** Server-rendered UI primitives; no client JavaScript is required for these. */

export type Tone = "neutral" | "info" | "accent" | "ok" | "warn" | "danger" | "purple" | "muted";

export function Badge({
  children,
  tone = "neutral",
  title,
  large = false,
}: {
  children: ReactNode;
  tone?: Tone;
  title?: string;
  large?: boolean;
}) {
  return (
    <span className={`badge tone-${tone}${large ? " badge-lg" : ""}`} title={title}>
      {children}
    </span>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  back,
}: {
  eyebrow?: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  back?: { href: string; label: string };
}) {
  return (
    <header className="page-header">
      <div style={{ minWidth: 0 }}>
        {back ? (
          <a className="back-link" href={back.href}>
            ← {back.label}
          </a>
        ) : null}
        {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
        <h1>{title}</h1>
        {description ? <div className="lede">{description}</div> : null}
      </div>
      {actions ? <div className="header-actions">{actions}</div> : null}
    </header>
  );
}

export function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="stat" data-tone={tone}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {note ? <div className="stat-note">{note}</div> : null}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function Notice({
  tone = "info",
  children,
}: {
  tone?: "ok" | "error" | "info";
  children: ReactNode;
}) {
  return <div className={`notice tone-${tone}`}>{children}</div>;
}

export function SectionCard({
  title,
  subtitle,
  actions,
  children,
  flush = false,
  id,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  id?: string;
}) {
  return (
    <section className={`card${flush ? " flush" : ""}`} id={id}>
      <div className="card-head">
        <div>
          <div className="card-title">{title}</div>
          {subtitle ? <div className="card-sub">{subtitle}</div> : null}
        </div>
        {actions ? <div className="row">{actions}</div> : null}
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

export function Field({
  label,
  hint,
  children,
  span = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  span?: boolean;
}) {
  return (
    <div className={`field${span ? " span-2" : ""}`}>
      <label>{label}</label>
      {children}
      {hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function Disclosure({
  summary,
  children,
  open = false,
}: {
  summary: ReactNode;
  children: ReactNode;
  open?: boolean;
}) {
  return (
    <details className="disclosure" open={open}>
      <summary>{summary}</summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

export function Callout({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "warn" | "danger";
}) {
  return <div className={`callout${tone === "info" ? "" : ` ${tone}`}`}>{children}</div>;
}

export function Meta({ children }: { children: ReactNode }) {
  return <div className="list-meta">{children}</div>;
}

export function KeyValues({ entries }: { entries: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="kv">
      {entries.map((entry) => (
        <div key={entry.label} style={{ display: "contents" }}>
          <dt>{entry.label}</dt>
          <dd>{entry.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Pre({ children, tall = false }: { children: string; tall?: boolean }) {
  return <pre className={`pre${tall ? " tall" : ""}`}>{children}</pre>;
}
