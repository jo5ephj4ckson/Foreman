export type PageSearchParams = Record<string, string | string[] | undefined>;

export function param(searchParams: PageSearchParams, key: string): string | undefined {
  const value = searchParams[key];
  if (Array.isArray(value)) return value[0];
  return value;
}

export type NoticeTone = "ok" | "error" | "info";

export interface NoticeMessage {
  tone: NoticeTone;
  message: string;
}

/** Reads the notice/error query parameters written by server actions. */
export function readNotice(searchParams: PageSearchParams): NoticeMessage | null {
  const error = param(searchParams, "error");
  if (error) return { tone: "error", message: error };
  const notice = param(searchParams, "notice");
  if (notice) return { tone: "ok", message: notice };
  const info = param(searchParams, "info");
  if (info) return { tone: "info", message: info };
  return null;
}

export function withNotice(path: string, notice: NoticeMessage): string {
  const [base, query] = path.split("?");
  const params = new URLSearchParams(query);
  params.set(notice.tone === "error" ? "error" : notice.tone === "info" ? "info" : "notice", notice.message);
  return `${base}?${params.toString()}`;
}

export function buildQuery(
  current: PageSearchParams,
  updates: Record<string, string | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(current)) {
    if (typeof value === "string" && value.length > 0) params.set(key, value);
    if (Array.isArray(value) && value.length > 0) params.set(key, value[0]);
  }
  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined || value.length === 0) params.delete(key);
    else params.set(key, value);
  }
  const query = params.toString();
  return query.length > 0 ? `?${query}` : "";
}
