import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Foreman — project orchestration",
  description:
    "Foreman is a supervisory layer above AI agents: intent, authorization, verification and an audit trail.",
};

const NAV = [
  { href: "/", label: "Command center", glyph: "◈" },
  { href: "/projects", label: "Projects", glyph: "▤" },
  { href: "/decisions", label: "Decisions", glyph: "§" },
  { href: "/verification", label: "Verification", glyph: "✓" },
  { href: "/agents", label: "Agents", glyph: "⌬" },
  { href: "/activity", label: "Activity", glyph: "≡" },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const owner = process.env.FOREMAN_OWNER_NAME?.trim() || "Project Owner";
  return (
    <html lang="en">
      <body>
        <div className="shell">
          <aside className="sidebar">
            <Link href="/" className="brand">
              <span className="brand-mark">
                FORE<span>MAN</span>
              </span>
              <span className="brand-sub">Project orchestration</span>
            </Link>

            <nav className="nav" aria-label="Main">
              <div className="nav-label">Control</div>
              {NAV.map((item) => (
                <Link key={item.href} href={item.href}>
                  <span className="nav-glyph" aria-hidden>
                    {item.glyph}
                  </span>
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="sidebar-foot">
              <div className="mono faint small" style={{ letterSpacing: "0.12em" }}>
                HUMAN AUTHORITY
              </div>
              <strong>{owner}</strong>
              <div className="side-note">
                Single-operator local MVP. No agent output is accepted automatically.
              </div>
            </div>
          </aside>

          <main className="main">
            <div className="page">{children}</div>
          </main>
        </div>
      </body>
    </html>
  );
}
