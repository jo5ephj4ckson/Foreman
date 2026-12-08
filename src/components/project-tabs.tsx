import Link from "next/link";

const TABS = [
  { key: "overview", label: "Overview", suffix: "" },
  { key: "observations", label: "Observations", suffix: "/observations" },
  { key: "issues", label: "Issues", suffix: "/issues" },
  { key: "knowledge", label: "Knowledge", suffix: "/knowledge" },
] as const;

export function ProjectTabs({
  projectId,
  active,
}: {
  projectId: string;
  active: string;
}) {
  return (
    <div className="row" style={{ marginBottom: 20 }}>
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={`/projects/${projectId}${tab.suffix}`}
          className={`btn btn-sm ${tab.key === active ? "btn-primary" : "btn-ghost"}`}
        >
          {tab.label}
        </Link>
      ))}
    </div>
  );
}
