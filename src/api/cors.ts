import type { MiddlewareHandler } from "hono";

// Ponder 0.18 installs cors({ origin: "*" }) on its outer app before our routes
// and answers OPTIONS preflights itself. This module narrows the actual
// responses of our routes to an explicit allow-list (CORS_ORIGINS).

export const DEFAULT_DEV_ORIGIN = "http://localhost:3000";

export interface CorsOriginConfig {
  origins: ReadonlySet<string>;
  warnings: readonly string[];
}

/** True for an exact http(s) origin: scheme + host [+ port], no path, no trailing slash, no wildcard. */
export function isExactOrigin(entry: string): boolean {
  if (entry.includes("*")) return false;
  try {
    const url = new URL(entry);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return url.origin === entry;
  } catch {
    return false;
  }
}

/**
 * Parses CORS_ORIGINS (comma-separated exact origins). Invalid entries are
 * dropped with one count-only warning. Unset or empty falls back to
 * DEFAULT_DEV_ORIGIN outside production; in production it allows no browser
 * origin and warns, without throwing, so indexing keeps running.
 */
export function parseCorsOrigins(
  raw: string | undefined,
  nodeEnv: string | undefined,
): CorsOriginConfig {
  const isProduction = nodeEnv === "production";
  const entries = (raw ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (entries.length === 0) {
    return isProduction
      ? {
          origins: new Set(),
          warnings: ["CORS_ORIGINS is not set in production: no browser origin is allowed"],
        }
      : { origins: new Set([DEFAULT_DEV_ORIGIN]), warnings: [] };
  }

  const valid = entries.filter(isExactOrigin);
  const warnings: string[] = [];
  const invalidCount = entries.length - valid.length;
  if (invalidCount > 0) {
    warnings.push(
      `CORS_ORIGINS: ignored ${invalidCount} of ${entries.length} entries (expected exact http(s) origins without path, trailing slash or wildcard)`,
    );
  }
  if (valid.length === 0) {
    warnings.push("CORS_ORIGINS has no valid entry: no browser origin is allowed");
  }
  return { origins: new Set(valid), warnings };
}

function appendVaryOrigin(headers: Headers): void {
  const current = headers.get("Vary");
  if (current === null || current.trim() === "") {
    headers.set("Vary", "Origin");
    return;
  }
  const tokens = current.split(",").map((token) => token.trim().toLowerCase());
  if (tokens.includes("origin") || tokens.includes("*")) return;
  headers.set("Vary", `${current}, Origin`);
}

/**
 * Runs after the route: echoes an allow-listed Origin in place of Ponder's "*",
 * otherwise strips the CORS headers. Never grants credentials.
 */
export function restrictCorsOrigin(allowed: ReadonlySet<string>): MiddlewareHandler {
  return async (c, next) => {
    await next();
    const headers = c.res.headers;
    headers.delete("Access-Control-Allow-Credentials");
    const origin = c.req.header("Origin");
    if (origin !== undefined && allowed.has(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
      appendVaryOrigin(headers);
    } else {
      headers.delete("Access-Control-Allow-Origin");
    }
  };
}
