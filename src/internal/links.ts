/**
 * Classification of link targets, shared by `<A>` and the router.
 */
import { asciiLowercase } from "../core/encoding";

const EXTERNAL_TARGET = /^(?:[/\\]{2}|[^/?#:]+:)/;

/**
 * True for an absolute URL (any scheme) or a protocol-relative one. Those are never routed. Browsers
 * read a backslash like a slash here, so `\\host` is protocol-relative too. Call this on the raw
 * text: normalizing first would turn `//host` into the same-origin path `/host`.
 */
export function isExternalTarget(text: string): boolean {
  return EXTERNAL_TARGET.test(text);
}

/** The path without its query and hash. */
export function pathOnly(href: string): string {
  const cut = href.search(/[?#]/);
  return cut === -1 ? href : href.slice(0, cut);
}

/**
 * A pathname without its trailing slashes, for keys that treat `/a` and `/a/` as one page. Scanned from the end, so the
 * time is linear: `pathname.replace(/\/+$/, "")` retries from every start position and takes quadratic time on
 * `////...a/`. The root becomes the empty string, as before.
 */
export function withoutTrailingSlashes(pathname: string): string {
  let end = pathname.length;
  while (end > 0 && pathname.charCodeAt(end - 1) === 47) end -= 1;
  return end === pathname.length ? pathname : pathname.slice(0, end);
}

/**
 * A pathname without a trailing slash (the root stays `/`), for active-state comparison. A router that ignores case
 * (the default) also compares ASCII letters without case, since it renders `/About` with the route of `/about`.
 */
export function comparablePath(pathname: string, caseSensitive: boolean): string {
  const trimmed = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  return caseSensitive ? trimmed : asciiLowercase(trimmed);
}

/** Joins the class names that are present, or returns undefined when none is. */
export function joinClasses(...values: readonly unknown[]): string | undefined {
  let out = "";
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed !== "") out = out === "" ? trimmed : `${out} ${trimmed}`;
    }
  }
  return out === "" ? undefined : out;
}
