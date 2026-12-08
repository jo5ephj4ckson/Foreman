import { randomUUID } from "node:crypto";

/** Opaque, URL-safe identifiers for every persisted entity. */
export function newId(): string {
  return randomUUID();
}

/** Short display form for dense UI surfaces. Never used for lookups. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function nowIso(clock: () => Date = () => new Date()): string {
  return clock().toISOString();
}

export function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base.length > 0 ? base : `project-${randomUUID().slice(0, 8)}`;
}

export function uniqueSlug(base: string, exists: (slug: string) => boolean): string {
  let candidate = base;
  let suffix = 2;
  while (exists(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}
