import { percentDecodeLenient } from "./encoding";
import { isSafeNavigationTarget, normalizeNavigationText } from "./url-safety";

/**
 * History with an owned, monotonic index, blockers and batched writes.
 *
 * Every entry this history writes carries its index in `history.state` (`__shadowIndex`), so a
 * popstate can be turned into a signed delta even when the browser reports no delta. Logical
 * state (the location the app sees) changes synchronously; physical writes to the platform are
 * queued and applied in one microtask, or at the next `flush()`, whichever comes first.
 *
 * Back and forward that a blocker vetoes are reverted with `go(-delta)`. The revert's own
 * popstate lands on the logical index and is ignored, so several fast traversals while a prompt
 * is open cannot desynchronize the index.
 */

/**
 * What caused a location change.
 * @since 1.0.0
 */
export type HistoryAction = "PUSH" | "REPLACE" | "POP";

/**
 * A location as the app sees it.
 * @since 1.0.0
 */
export interface HistoryLocation {
  readonly pathname: string;
  /** `""` or `?query`. */
  readonly search: string;
  /** `""` or `#fragment`. */
  readonly hash: string;
  readonly state: unknown;
  /** Owned index: 0 for the first entry, +1 per push. */
  readonly index: number;
}

/**
 * Notification sent to listeners after a committed change.
 * @since 1.0.0
 */
export interface HistoryUpdate {
  readonly action: HistoryAction;
  readonly location: HistoryLocation;
}

/**
 * A change that a blocker is considering.
 * @since 1.0.0
 */
export interface Transition {
  readonly action: HistoryAction;
  /** The location the change would produce. */
  readonly location: HistoryLocation;
  /** Index difference for POP, undefined otherwise. */
  readonly delta: number | undefined;
  /** Performs the change now, bypassing blockers once. No effect once superseded. */
  proceed(): void;
  /** Drops the change. For POP the location was already reverted, so nothing else happens. */
  cancel(): void;
}

/**
 * Called for every change while registered. Calling `proceed()` lets the change through.
 * @since 1.0.0
 */
export type Blocker = (transition: Transition) => void;

/**
 * A history over one location stack.
 * @since 1.0.0
 */
export interface History {
  readonly location: HistoryLocation;
  /** The change a blocker is holding, if any. */
  readonly pending: Transition | undefined;
  /** Number of entries in the stack. */
  readonly length: number;
  /**
   * Pushes an entry. Same URL with the same state is a no-op; same URL with new state replaces.
   * @returns true when the change was applied now, false when a blocker is holding it.
   * @throws TypeError for a target that fails the navigation-target check.
   */
  push(to: string, state?: unknown): boolean;
  /**
   * Replaces the current entry. Same rules as {@link History.push}. The router passes `settled` when a guard redirects a
   * traversal: the blockers let that one through already and are not asked again.
   */
  replace(to: string, state?: unknown, settled?: boolean): boolean;
  /** Traverses by `delta` entries. Zero does nothing. */
  go(delta: number): void;
  back(): void;
  forward(): void;
  /** Registers a listener for committed changes. Returns the unsubscribe function. */
  listen(listener: (update: HistoryUpdate) => void): () => void;
  /** Registers a blocker. Returns the function that removes it. */
  block(blocker: Blocker): () => void;
  /** Applies queued physical writes now. */
  flush(): void;
  /** Removes platform listeners and drops blockers and queued writes. */
  destroy(): void;
}

/**
 * A browser-backed history.
 * @since 1.0.0
 */
export interface BrowserHistory extends History {
  /**
   * While `shouldBlock()` returns true, the page's unload is prevented (for example to warn about
   * unsaved work). Only document-leaving unloads are affected, never in-app navigation.
   * @returns Removes the guard.
   */
  guardUnload(shouldBlock: () => boolean): () => void;
}

/**
 * The event object a window listener receives.
 * @since 1.0.0
 */
export interface WindowEventLike {
  preventDefault(): void;
  returnValue: unknown;
}

/**
 * The part of `window` a browser history needs. Tests supply a fake.
 * @since 1.0.0
 */
export interface WindowLike {
  readonly location: { readonly pathname: string; readonly search: string; readonly hash: string };
  readonly history: {
    readonly state: unknown;
    readonly length: number;
    pushState(state: unknown, title: string, url: string): void;
    replaceState(state: unknown, title: string, url: string): void;
    go(delta: number): void;
  };
  addEventListener(
    type: "popstate" | "beforeunload",
    listener: (event: WindowEventLike) => void,
  ): void;
  removeEventListener(
    type: "popstate" | "beforeunload",
    listener: (event: WindowEventLike) => void,
  ): void;
}

/**
 * Options shared by the three history factories.
 * @since 1.0.0
 */
export interface HistoryOptions {
  /** Schedules the physical-write flush. Defaults to a microtask. */
  readonly scheduleFlush?: (run: () => void) => void;
}

/**
 * Options for {@link createMemoryHistory}.
 * @since 1.0.0
 */
export interface MemoryHistoryOptions extends HistoryOptions {
  /** Starting stack, as paths. Defaults to `["/"]`. */
  readonly initialEntries?: readonly string[];
  /** Index of the starting entry. Defaults to the last one. */
  readonly initialIndex?: number;
}

const INDEX_KEY = "__shadowIndex";
const STATE_KEY = "__shadowState";

interface RawLocation {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

interface WriteOperation {
  readonly replace: boolean;
  readonly index: number;
  readonly location: RawLocation;
  readonly raw: unknown;
}

/** The platform the core drives: memory, browser or hash. */
interface Platform {
  readLocation(): RawLocation;
  readRawState(): unknown;
  write(operation: WriteOperation): void;
  /** Traverses. Browsers may report the result later through `attach`'s handler. */
  go(delta: number): void;
  attach(onPop: () => void): () => void;
  size(): number;
}

interface Stamp {
  readonly index: number;
  readonly state: unknown;
}

function stampOf(index: number, state: unknown): Record<string, unknown> {
  return { [INDEX_KEY]: index, [STATE_KEY]: state };
}

function readStamp(raw: unknown): Stamp | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  const index = record[INDEX_KEY];
  if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) return undefined;
  return { index, state: record[STATE_KEY] };
}

function hrefOf(location: RawLocation): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

/**
 * Removes dot segments, keeping a trailing slash when the input had one. A dot written `%2e` (any case) counts as a
 * dot, as the URL standard reads it: the browser resolves `/a/%2e%2e/b` to `/b` when the URL is written to the address
 * bar, so the router must resolve it the same way, or its location and the browser's would name different pages.
 */
function normalizeDots(path: string): string {
  const out: string[] = [];
  let slash = false;
  for (const segment of path.split("/").slice(1)) {
    const dot = segment.replaceAll(/%2e/gi, ".");
    slash = dot === "" || dot === "." || dot === "..";
    // No empty segment first: `/a/..//host` would become `//host`, a protocol-relative URL for pushState.
    if (dot === "..") out.pop();
    else if (dot !== "." && (out.length > 0 || dot !== "")) out.push(segment);
  }
  const result = `/${out.join("/")}`;
  return slash && !result.endsWith("/") ? `${result}/` : result;
}

interface TargetParts {
  readonly path: string;
  /** `undefined` when the target has no `?`. */
  readonly query: string | undefined;
  readonly hash: string;
}

function splitTarget(text: string): TargetParts {
  const hashAt = text.indexOf("#");
  const hash = hashAt < 0 ? "" : text.slice(hashAt);
  const beforeHash = hashAt < 0 ? text : text.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  const query = queryAt < 0 ? undefined : beforeHash.slice(queryAt);
  const path = queryAt < 0 ? beforeHash : beforeHash.slice(0, queryAt);
  return { path, query, hash: hash === "#" ? "" : hash };
}

function normalizeQuery(query: string | undefined): string {
  return query === undefined || query === "?" ? "" : query;
}

/**
 * Resolves a navigation target against the current location. A query-only target keeps the
 * current pathname; a hash-only target keeps the query; relative paths resolve against the current
 * directory.
 *
 * @throws TypeError for a target that fails the scheme check.
 * @example
 * import { resolveLocation } from "@shadow-js/router/core";
 * resolveLocation({ pathname: "/posts/7", search: "?page=2" }, "edit"); // { pathname: "/posts/edit", search: "", hash: "" }
 * resolveLocation({ pathname: "/posts/7", search: "?page=2" }, "?tab=b"); // { pathname: "/posts/7", search: "?tab=b", hash: "" }
 * @since 1.0.0
 */
export function resolveLocation(
  current: { readonly pathname: string; readonly search: string },
  to: string,
): { readonly pathname: string; readonly search: string; readonly hash: string } {
  const text = normalizeNavigationText(to);
  if (text === undefined || !isSafeNavigationTarget(text)) {
    throw new TypeError(
      __DEV__ ? `unsafe navigation target: ${JSON.stringify(to)}` : "SHADOW_UNSAFE_TARGET",
    );
  }
  const { path, query, hash } = splitTarget(text);
  const { pathname, search } = current;
  if (path === "")
    return { pathname, search: query === undefined ? search : normalizeQuery(query), hash };
  return {
    pathname: normalizeDots(
      path.startsWith("/") ? path : pathname.slice(0, pathname.lastIndexOf("/") + 1) + path,
    ),
    search: normalizeQuery(query),
    hash,
  };
}

/** Parses a path-like string (a hash route or an initial entry) without relative resolution. */
function parseAbsolute(text: string): RawLocation {
  const { path, query, hash } = splitTarget(text);
  return {
    pathname: path.startsWith("/") ? path : `/${path}`,
    search: normalizeQuery(query),
    hash,
  };
}

/**
 * Decodes a hash for scrolling or lookups. Never throws: malformed escapes stay literal.
 *
 * @param hash `#fragment` or `fragment`.
 * @returns The decoded fragment without `#`.
 * @example decodeHash("#%") // "%"
 * @since 1.0.0
 */
export function decodeHash(hash: string): string {
  return percentDecodeLenient(hash.startsWith("#") ? hash.slice(1) : hash);
}

/** The logical entry for a platform location (copied, so the platform's own object is never held). */
function entryAt(location: RawLocation, state: unknown, index: number): HistoryLocation {
  return {
    pathname: location.pathname,
    search: location.search,
    hash: location.hash,
    state,
    index,
  };
}

/** The core: logical state, blockers, batching and the POP algorithm. */
function createCore(platform: Platform, options: HistoryOptions): History {
  const scheduleFlush = options.scheduleFlush ?? ((run: () => void): void => queueMicrotask(run));
  const listeners = new Set<(update: HistoryUpdate) => void>();
  const blockers: Blocker[] = [];
  let destroyed = false;
  let queue: WriteOperation[] = [];
  let pending: Transition | undefined;
  let bypassIndex: number | undefined;
  /** How far the platform is past the logical position while the blockers are asked about a POP. */
  let ahead = 0;
  /**
   * Set while a revert was sent and its popstate has not arrived: a traversal sent now would be dropped together with it.
   * Holds the POP that was let through meanwhile, or null.
   */
  let resume: Transition | null | undefined;

  const initialStamp = readStamp(platform.readRawState());
  if (initialStamp === undefined) {
    platform.write({
      replace: true,
      index: 0,
      location: platform.readLocation(),
      raw: stampOf(0, undefined),
    });
  }
  let current = entryAt(platform.readLocation(), initialStamp?.state, initialStamp?.index ?? 0);

  function flush(): void {
    const operations = queue;
    queue = [];
    for (const operation of operations) platform.write(operation);
  }

  function enqueue(operation: WriteOperation): void {
    const last = queue[queue.length - 1];
    if (operation.replace && last !== undefined) {
      // A replace that follows a queued write changes that write's target: push + replace = push.
      queue[queue.length - 1] = { ...last, location: operation.location, raw: operation.raw };
    } else {
      queue.push(operation);
    }
    // The first write in the queue asks for the flush that empties it.
    if (last === undefined) scheduleFlush(flush);
  }

  function notify(action: HistoryAction, location: HistoryLocation): void {
    const update: HistoryUpdate = { action, location };
    let failure: { readonly error: unknown } | undefined;
    for (const listener of [...listeners]) {
      try {
        listener(update);
      } catch (error) {
        // Every listener runs; the first failure is rethrown afterward.
        failure ??= { error };
      }
    }
    if (failure !== undefined) throw failure.error;
  }

  function commitWrite(action: "PUSH" | "REPLACE", location: RawLocation, data: unknown): void {
    const push = action === "PUSH";
    current = entryAt(location, data, push ? current.index + 1 : current.index);
    enqueue({ replace: !push, index: current.index, location, raw: stampOf(current.index, data) });
    notify(action, current);
  }

  function makeTransition(
    action: HistoryAction,
    location: HistoryLocation,
    delta: number | undefined,
  ): Transition {
    const transition: Transition = {
      action,
      location,
      delta,
      proceed(): void {
        if (pending !== transition) return;
        pending = undefined;
        perform(transition);
      },
      cancel(): void {
        if (pending === transition) pending = undefined;
      },
    };
    return transition;
  }

  function perform(transition: Transition): void {
    if (transition.action === "POP") {
      if (ahead !== 0) {
        // Let through while it was asked about: the platform is there already.
        ahead = 0;
        commitPop(transition.location);
        return;
      }
      if (resume !== undefined) {
        resume = transition;
        return;
      }
      // The location was reverted when the POP was held, so `delta` is relative to the logical
      // position. The target index identifies the popstate that should be let through.
      const delta = transition.delta ?? 0;
      bypassIndex = current.index + delta;
      platform.go(delta);
      return;
    }
    commitWrite(transition.action, transition.location, transition.location.state);
  }

  /** Offers a transition to the blockers. Returns true when one of them let it through. */
  function offer(transition: Transition): boolean {
    pending = transition;
    for (const blocker of [...blockers]) {
      blocker(transition);
      if (pending !== transition) return true;
    }
    return false;
  }

  /** Moves the platform back to the logical position after a POP that was not let through. */
  function revert(): void {
    if (ahead === 0) return;
    const delta = ahead;
    ahead = 0;
    resume = null;
    platform.go(-delta);
  }

  function commitPop(location: HistoryLocation): void {
    current = location;
    notify("POP", current);
  }

  function onPop(): void {
    if (destroyed) return;
    flush();
    const location = platform.readLocation();
    const stamp = readStamp(platform.readRawState());
    // Each of these waits for one popstate; whichever arrives first ends the wait.
    const bypass = bypassIndex;
    const resumed = resume;
    bypassIndex = undefined;
    resume = undefined;
    if (stamp === undefined) {
      // An entry this history did not write (a native `#fragment` click pushes one). Adopt it one past
      // the logical index, so it stays distinct from the entry before it and Back returns there.
      // Blockers are not asked.
      const adopted = current.index + 1;
      platform.write({
        replace: true,
        index: adopted,
        location,
        raw: stampOf(adopted, undefined),
      });
      commitPop(entryAt(location, undefined, adopted));
      return;
    }
    const delta = stamp.index - current.index;
    if (delta === 0) {
      if (resumed) perform(resumed);
      return;
    }
    const entry = entryAt(location, stamp.state, stamp.index);
    if (stamp.index === bypass || blockers.length === 0) {
      commitPop(entry);
      return;
    }
    // The browser already moved; the logical location stays put while a blocker decides. Only a POP that is held is
    // reverted: a revert and the traversal that repeats it in the same task cancel each other in a browser. The revert's
    // popstate lands on current.index and is ignored above.
    ahead = delta;
    try {
      offer(makeTransition("POP", entry, delta));
    } finally {
      revert();
    }
  }

  function navigate(
    action: "PUSH" | "REPLACE",
    to: string,
    data: unknown,
    settled?: boolean,
  ): boolean {
    if (destroyed) return false;
    const target = resolveLocation(current, to);
    let effective: "PUSH" | "REPLACE" = action;
    if (hrefOf(target) === hrefOf(current)) {
      if (Object.is(data, current.state)) return true;
      effective = "REPLACE";
    }
    // A blocker that navigates instead of answering starts from the logical position.
    revert();
    pending = undefined;
    // The revert is still waited for; the POP it held back is not wanted anymore.
    if (resume) resume = null;
    const transition = makeTransition(effective, entryAt(target, data, current.index), undefined);
    if (settled === true || blockers.length === 0) {
      perform(transition);
      return true;
    }
    return offer(transition);
  }

  function goBy(delta: number): void {
    if (destroyed || delta === 0) return;
    revert();
    flush();
    platform.go(delta);
  }

  const detach = platform.attach(onPop);

  return {
    get location(): HistoryLocation {
      return current;
    },
    get pending(): Transition | undefined {
      return pending;
    },
    get length(): number {
      return platform.size();
    },
    push(to: string, data?: unknown): boolean {
      return navigate("PUSH", to, data);
    },
    replace(to: string, data?: unknown, settled?: boolean): boolean {
      return navigate("REPLACE", to, data, settled);
    },
    go: goBy,
    back(): void {
      goBy(-1);
    },
    forward(): void {
      goBy(1);
    },
    listen(listener: (update: HistoryUpdate) => void): () => void {
      listeners.add(listener);
      return (): void => {
        listeners.delete(listener);
      };
    },
    block(blocker: Blocker): () => void {
      blockers.push(blocker);
      return (): void => {
        const at = blockers.indexOf(blocker);
        if (at >= 0) blockers.splice(at, 1);
      };
    },
    flush,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      detach();
      listeners.clear();
      blockers.length = 0;
      pending = undefined;
      queue = [];
    },
  };
}

/**
 * An in-memory history for tests, servers and non-browser hosts.
 *
 * @param options Initial stack, index and flush scheduler.
 * @returns A history whose stack lives in this object.
 * @example
 * const history = createMemoryHistory({ initialEntries: ["/", "/about"] });
 * history.push("/posts/1");
 * history.back();
 * @since 1.0.0
 */
export function createMemoryHistory(options: MemoryHistoryOptions = {}): History {
  const paths = options.initialEntries ?? ["/"];
  const entries: { location: RawLocation; raw: unknown }[] = paths.map((path, position) => ({
    location: parseAbsolute(path),
    raw: stampOf(position, undefined),
  }));
  let position = options.initialIndex ?? entries.length - 1;
  if (position < 0 || position >= entries.length) {
    throw new RangeError(
      __DEV__
        ? `initialIndex ${position} is outside the ${entries.length} entries`
        : "SHADOW_INITIAL_INDEX",
    );
  }
  let handler: (() => void) | undefined;

  const platform: Platform = {
    readLocation(): RawLocation {
      return entries[position]?.location ?? parseAbsolute("");
    },
    readRawState(): unknown {
      return entries[position]?.raw;
    },
    write(operation: WriteOperation): void {
      const { index, location, raw } = operation;
      // A push drops what followed the entry before it.
      if (!operation.replace) entries.splice(index, entries.length, { location, raw });
      else if (index < entries.length) entries[index] = { location, raw };
      position = index;
    },
    go(delta: number): void {
      const next = position + delta;
      if (next < 0 || next >= entries.length) return;
      position = next;
      handler?.();
    },
    attach(onPop: () => void): () => void {
      handler = onPop;
      return (): void => {
        handler = undefined;
      };
    },
    size(): number {
      return entries.length;
    },
  };
  return createCore(platform, options);
}

function browserLocation(win: WindowLike): RawLocation {
  const location = win.location;
  return {
    pathname: location.pathname === "" ? "/" : location.pathname,
    search: normalizeQuery(location.search),
    hash: location.hash === "#" ? "" : location.hash,
  };
}

function platformForBrowser(win: WindowLike, hashMode: boolean): Platform {
  return {
    readLocation(): RawLocation {
      if (!hashMode) return browserLocation(win);
      const text = win.location.hash.startsWith("#")
        ? win.location.hash.slice(1)
        : win.location.hash;
      return parseAbsolute(text);
    },
    readRawState(): unknown {
      return win.history.state;
    },
    write(operation: WriteOperation): void {
      const url = hashMode ? `#${hrefOf(operation.location)}` : hrefOf(operation.location);
      if (operation.replace) {
        win.history.replaceState(operation.raw, "", url);
      } else {
        win.history.pushState(operation.raw, "", url);
      }
    },
    go(delta: number): void {
      win.history.go(delta);
    },
    attach(onPop: () => void): () => void {
      win.addEventListener("popstate", onPop);
      return (): void => {
        win.removeEventListener("popstate", onPop);
      };
    },
    size(): number {
      return win.history.length;
    },
  };
}

/**
 * Adds an unload guard to a browser history. The object is extended in place rather than copied,
 * so the live getters of the history keep working. `destroy()` also removes every guard.
 */
function withUnloadGuard(core: History, win: WindowLike): BrowserHistory {
  const releases = new Set<() => void>();
  const destroyCore = core.destroy;
  return Object.assign(core, {
    guardUnload(shouldBlock: () => boolean): () => void {
      const listener = (event: WindowEventLike): void => {
        if (shouldBlock()) {
          event.preventDefault();
          event.returnValue = "";
        }
      };
      win.addEventListener("beforeunload", listener);
      const release = (): void => {
        win.removeEventListener("beforeunload", listener);
        releases.delete(release);
      };
      releases.add(release);
      return release;
    },
    destroy(): void {
      for (const release of [...releases]) release();
      destroyCore();
    },
  });
}

/**
 * A history over `window.history` with paths (`/a/b`).
 *
 * @param win Window-like object; tests pass a fake.
 * @param options Flush scheduler.
 * @returns A browser history. Call `destroy()` to remove the popstate listener.
 * @example
 * import { createBrowserHistory } from "@shadow-js/router/core";
 * const history = createBrowserHistory(window);
 * history.push("/posts/7");
 * history.destroy(); // removes the popstate listener
 * @since 1.0.0
 */
export function createBrowserHistory(
  win: WindowLike,
  options: HistoryOptions = {},
): BrowserHistory {
  return withUnloadGuard(createCore(platformForBrowser(win, false), options), win);
}

/**
 * A history over the URL fragment (`#/a/b`), for hosts that cannot change the path.
 *
 * @param win Window-like object; tests pass a fake.
 * @param options Flush scheduler.
 * @returns A hash history.
 * @example
 * import { createHashHistory } from "@shadow-js/router/core";
 * const history = createHashHistory(window);
 * history.push("/posts/7"); // the URL fragment becomes "#/posts/7"
 * @since 1.0.0
 */
export function createHashHistory(win: WindowLike, options: HistoryOptions = {}): BrowserHistory {
  return withUnloadGuard(createCore(platformForBrowser(win, true), options), win);
}
