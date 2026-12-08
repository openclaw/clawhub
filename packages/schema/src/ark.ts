import "./arkConfig.js";
import { ArkErrors } from "arktype";

export type ArkValidator<T> = (data: unknown) => T | ArkErrors;

export function parseArk<T>(schema: ArkValidator<T>, data: unknown, label: string) {
  const result = schema(data);
  if (result instanceof ArkErrors) {
    throw new Error(`${label}: ${formatArkErrors(result)}`);
  }
  return result;
}

/** One failed location as ClawHub reports it to publishers. */
type ArkProblem = {
  path: readonly PropertyKey[];
  /** What the value must be, where ClawHub has always shown it; otherwise undefined. */
  description: string | undefined;
};

// The error text publishers see is part of ClawHub's API contract, so it is derived from
// error codes rather than from whatever arktype's current version attaches to an error.
// These are the checks whose description arktype 2 exposed ("a string", "1", "an array",
// "an integer", ...). Missing keys (required), undeclared keys, unions and their
// discriminants never had one and keep the caller's fallback, as do predicate errors
// that carry no description (ctx.mustBe).
const DESCRIBED_CODES: ReadonlySet<string> = new Set([
  "after",
  "before",
  "divisor",
  "domain",
  "exactLength",
  "max",
  "maxLength",
  "min",
  "minLength",
  "pattern",
  "predicate",
  "proto",
  "unit",
]);

function describeError(error: unknown): string | undefined {
  const { code, description } = error as { code?: unknown; description?: unknown };
  if (typeof code !== "string" || !DESCRIBED_CODES.has(code)) return undefined;
  return typeof description === "string" ? description : undefined;
}

/**
 * The problems in `errors`, one per failed location, in arktype's traversal order.
 * arktype 2 merged checks failing at one location into a single undescribed error and
 * arktype 3 reports each separately; both collapse to one undescribed problem here.
 */
export function arkProblems(errors: ArkErrors): ArkProblem[] {
  const byPath = new Map<string, { path: readonly PropertyKey[]; descriptions: unknown[] }>();
  for (const error of errors) {
    const path: readonly PropertyKey[] = Array.isArray(error.path) ? [...error.path] : [];
    // Segment-aware, so a literal "a.b" key never merges with a nested a -> b path.
    const key = JSON.stringify(path.map(String));
    const existing = byPath.get(key);
    if (existing) existing.descriptions.push(describeError(error));
    else byPath.set(key, { path, descriptions: [describeError(error)] });
  }
  return [...byPath.values()].map(({ path, descriptions }) => ({
    path,
    description: descriptions.length === 1 ? (descriptions[0] as string | undefined) : undefined,
  }));
}

export function formatArkErrors(errors: ArkErrors) {
  const parts: string[] = [];
  for (const problem of arkProblems(errors)) {
    if (parts.length >= 3) break;
    const path = problem.path.map(String).join(".");
    const location = path ? `${path}: ` : "";
    parts.push(`${location}${problem.description ?? "invalid value"}`);
  }
  // `count` is the number of failed checks, which can exceed the number of locations.
  if (errors.count > parts.length) {
    parts.push(`+${errors.count - parts.length} more`);
  }
  return parts.join("; ");
}
