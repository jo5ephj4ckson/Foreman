import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { describeError } from "@/domain/errors";
import { withNotice, type NoticeTone } from "@/lib/params";

/** Helpers for reading FormData and for the action result → redirect pattern. */

export function formText(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export function formOptional(formData: FormData, key: string): string | null {
  const value = formText(formData, key).trim();
  return value.length > 0 ? value : null;
}

export function formList(formData: FormData, key: string): string[] {
  return formData
    .getAll(key)
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function formLines(formData: FormData, key: string): string[] {
  return [
    ...new Set(
      formText(formData, key)
        .split(/\r?\n|,/)
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
}

export function formBool(formData: FormData, key: string): boolean {
  const value = formData.get(key);
  return value === "on" || value === "true" || value === "1";
}

export function formNumber(formData: FormData, key: string): number | undefined {
  const raw = formText(formData, key).trim();
  if (raw.length === 0) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function formIsoDate(formData: FormData, key: string): string | null {
  const raw = formText(formData, key).trim();
  if (raw.length === 0) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toISOString();
}

function redirectWith(path: string, tone: NoticeTone, message: string): never {
  revalidatePath("/", "layout");
  redirect(withNotice(path, { tone, message }));
}

interface RunFormActionOptions<T> {
  path: string;
  success: string | ((result: T) => string);
  action: () => T | Promise<T>;
}

/**
 * Runs a mutating action, then redirects with a notice. Redirects are always
 * raised outside the try/catch so a NEXT_REDIRECT is never swallowed.
 */
export async function runFormAction<T>(options: RunFormActionOptions<T>): Promise<void> {
  let message: string;
  try {
    const result = await options.action();
    message = typeof options.success === "string" ? options.success : options.success(result);
  } catch (error) {
    redirectWith(options.path, "error", describeError(error));
  }
  redirectWith(options.path, "ok", message);
}

export async function runCreateAction<T>(
  failurePath: string,
  action: () => T | Promise<T>,
  successPath: (result: T) => string,
  successMessage: string,
): Promise<void> {
  let result: T;
  try {
    result = await action();
  } catch (error) {
    redirectWith(failurePath, "error", describeError(error));
  }
  redirectWith(successPath(result), "ok", successMessage);
}
