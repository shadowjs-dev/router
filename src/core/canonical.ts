/**
 * Canonical text for cache keys. Two values produce the same text exactly when they are equal as
 * data: object keys are sorted, arrays keep their order, and strings are JSON-quoted so that
 * separators inside values cannot collide.
 *
 * Only plain data is accepted. Map, Set, Date, class instances, BigInt, functions and symbols
 * would collide or change meaning when reduced to text, so they throw instead.
 */

function isPlainObject(value: unknown): boolean {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Encodes a primitive value, or returns `undefined` for objects/unsupported types. */
function primitiveText(value: unknown): string | undefined {
  if (value === null) return "z";
  if (value === undefined) return "u";
  if (typeof value === "boolean") return value ? "T" : "F";
  if (typeof value === "number") return `n${Object.is(value, -0) ? "0" : String(value)};`;
  if (typeof value === "string") return `s${JSON.stringify(value)};`;
  return undefined;
}

/** The general walk: iterative, so nesting depth cannot exhaust the call stack. It also refuses what is not plain data. */
function walkText(value: unknown): string {
  let text = "";
  // What is still to write, last first. A container puts its end here before its members, and stays in `inside` until then.
  const rest: (() => void)[] = [];
  const inside = new Set<unknown>();
  const visit = (current: unknown): void => {
    const simple = primitiveText(current);
    if (simple !== undefined) {
      text += simple;
      return;
    }
    if (typeof current !== "object")
      throw new TypeError(
        __DEV__ ? `cannot build a cache key from a ${typeof current} value` : "SHADOW_CACHE_KEY",
      );
    if (inside.has(current))
      throw new TypeError(
        __DEV__ ? "cannot build a cache key from a cyclic value" : "SHADOW_CACHE_KEY_CYCLE",
      );
    const list = Array.isArray(current);
    if (!(list || isPlainObject(current)))
      throw new TypeError(
        __DEV__ ? "cannot build a cache key from a non-plain object" : "SHADOW_CACHE_KEY_OBJECT",
      );
    const keys = list ? current : Object.keys(current as object).sort();
    inside.add(current);
    text += list ? "[" : "{";
    rest.push(() => {
      inside.delete(current);
      text += list ? "]" : "}";
    });
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const key = list ? index : (keys[index] as string);
      rest.push(() => {
        if (index > 0) text += ",";
        if (!list) text += `${JSON.stringify(key)}:`;
        visit((current as Record<string | number, unknown>)[key]);
      });
    }
  };
  visit(value);
  for (let next = rest.pop(); next !== undefined; next = rest.pop()) next();
  return text;
}

/**
 * Writes the outer `depth` levels directly, which is all of most keys, and hands what is deeper to the walk (a cycle is
 * deeper than any limit), as it does anything that is not plain data.
 */
function textOf(value: unknown, depth: number): string {
  const simple = primitiveText(value);
  if (simple !== undefined) return simple;
  const list = Array.isArray(value);
  if (depth === 0 || !(list || isPlainObject(value))) return walkText(value);
  const keys = list ? value : Object.keys(value as object).sort();
  let text = "";
  for (let index = 0; index < keys.length; index += 1) {
    const key = list ? index : (keys[index] as string);
    if (index > 0) text += ",";
    if (!list) text += `${JSON.stringify(key)}:`;
    text += textOf((value as Record<string | number, unknown>)[key], depth - 1);
  }
  return list ? `[${text}]` : `{${text}}`;
}

/**
 * Serializes plain data to a canonical string. Iterative, so nesting depth cannot exhaust the
 * call stack.
 *
 * @param value Plain data: null, undefined, boolean, number, string, arrays and plain objects.
 * @returns Canonical text.
 * @throws TypeError for a non-plain value, a BigInt, a function, a symbol, or a cycle.
 * @example canonicalKey({ b: 1, a: [true] }) === canonicalKey({ a: [true], b: 1 }) // true
 * @since 1.0.0
 */
export function canonicalKey(value: unknown): string {
  return textOf(value, 4);
}
