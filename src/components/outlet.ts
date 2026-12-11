import { type Accessor, onCleanup, untrack, useContext, useMemo } from "@shadow-js/core";
import type { ErrorBoundaryProps } from "@shadow-js/web";
import { type RouterCore, type Slot, SlotContext, type SlotInfo } from "../internal/core";
import { LoaderFailure } from "../internal/failure";
import { callComponent, currentCore, withSlot } from "../internal/render";
import type { RenderedMatch, RouteSpec } from "../types";

/**
 * The children type a boundary takes. The content a route builds is a valid child at runtime; naming
 * the type from the boundary's own props keeps this file in step with the runtime's declarations.
 */
type BoundaryChildren = NonNullable<ErrorBoundaryProps["children"]>;

/**
 * Renders the child route of the current depth.
 *
 * The depth is one more than the nearest route above (the root Outlet is depth 0). The Outlet
 * rebuilds only when the route at its depth changes id, so a layout keeps its state across
 * navigations between its children. A route that leaves the match list is disposed with everything
 * it created. A route's `error` needs the `errors` feature and its `head` the `head` feature; the
 * router refuses either one when the feature is missing.
 *
 * @returns An accessor of the content, to be inserted where the outlet sits.
 * @example
 * const layout = () => <main><Outlet /></main>;
 * @since 1.0.0
 */
export function Outlet(): Accessor<unknown> {
  const core = currentCore("Outlet");
  const parent = useContext(SlotContext);
  const depth = parent === null ? 0 : parent.depth + 1;
  const slot = core.slotAt(depth);
  return useMemo<unknown>(() => {
    const current = slot();
    return untrack(() => renderSlot(core, current));
  });
}

/** The content of one slot, built inside the owner the Outlet's memo provides. */
function renderSlot(core: RouterCore, slot: Slot): unknown {
  if (slot.kind === "none") return null;
  if (slot.kind === "pending") {
    return slot.pending === undefined
      ? null
      : withSlot({ depth: slot.depth, routeId: undefined, kind: "pending" }, () =>
          callComponent(slot.pending as () => unknown),
        );
  }
  const entry = slot.entry;
  const spec = entry === undefined ? undefined : core.specOf(entry.id);
  if (entry === undefined || spec === undefined) return null;
  const info: SlotInfo = { depth: slot.depth, routeId: entry.id, kind: entry.kind };
  const body = (): unknown => withSlot(info, () => routeBody(core, slot.depth, entry, spec));
  const error = entry.kind === "route" ? spec.error : undefined;
  const boundary = error === undefined ? undefined : core.capabilities.boundary;
  if (boundary === undefined || error === undefined) return body();
  return boundary({
    // The boundary's error, as the router is configured to show it (see RouterOptions.presentError).
    fallback: (failure: unknown, reset: () => void): unknown => {
      onCleanup(core.registerReset(reset));
      return callComponent(error, {
        error: core.presentError(failure),
        reset,
        retry: (): void => {
          void core.router.invalidate().finally(reset);
        },
      });
    },
    get children(): BoundaryChildren {
      return body() as BoundaryChildren;
    },
  });
}

/**
 * The route's own content. A loader failure is thrown here, which is inside the error boundary (when
 * the route has one), so the error component receives it.
 */
function routeBody(
  core: RouterCore,
  depth: number,
  entry: RenderedMatch,
  spec: RouteSpec,
): unknown {
  if (entry.kind === "notFound") {
    // The not-found UI is the leaf of its chain: its own metadata (`notFoundMetadata`) applies, as on the server.
    core.capabilities.metadata?.(core, depth);
    return spec.notFound === undefined ? null : callComponent(spec.notFound);
  }
  if (entry.loaderData instanceof LoaderFailure) throw entry.loaderData.error;
  if (spec.head !== undefined) core.capabilities.head?.(core, depth, spec.head);
  core.capabilities.metadata?.(core, depth);
  return spec.component === undefined ? Outlet() : callComponent(spec.component);
}
