import { describe, expect, it } from "vitest";
import { loaderCache } from "../src/features/loaders";
import { searchValidation } from "../src/features/search";
import { createMemoryHistory, createRouter, defineRoute, type RouteDefinition } from "../src/index";

/**
 * Wraps `listen` of a history so the test sees every listener that is still registered. The router
 * subscribes through the history object, so the count is what the router left behind.
 */
function countListeners(history: ReturnType<typeof createMemoryHistory>): () => number {
  let active = 0;
  const listen = history.listen;
  history.listen = (listener) => {
    active += 1;
    const off = listen(listener);
    let done = false;
    return () => {
      if (done) return;
      done = true;
      active -= 1;
      off();
    };
  };
  return () => active;
}

const routes = [
  defineRoute("/", { component: () => "home" }),
  defineRoute("/about", { component: () => "about" }),
];

describe("router.dispose()", () => {
  it("[RTR-D1] releases every history listener the router registered", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const listeners = countListeners(history);
    const router = createRouter({ routes, history });
    await router.ready();
    expect(listeners()).toBeGreaterThan(0);
    router.dispose();
    expect(listeners()).toBe(0);
  });

  it("[RTR-D2] after dispose a change of the history does not move the router", async () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    const router = createRouter({ routes, history });
    await router.ready();
    router.dispose();
    history.push("/about");
    await Promise.resolve();
    await Promise.resolve();
    expect(router.state.location()?.pathname).toBe("/");
  });

  it("[RTR-D3] dispose leaves a history the caller supplied alive (the caller destroys it)", () => {
    const history = createMemoryHistory({ initialEntries: ["/"] });
    let destroyed = 0;
    const destroy = history.destroy;
    history.destroy = () => {
      destroyed += 1;
      destroy();
    };
    const supplied = createRouter({ routes, history });
    supplied.dispose();
    expect(destroyed).toBe(0);
  });

  it("[RTR-D4] dispose is idempotent and a disposed router refuses navigation", async () => {
    const router = createRouter({ routes });
    await router.ready();
    router.dispose();
    router.dispose();
    const outcome = await router.navigate("/about");
    expect(outcome.kind).toBe("canceled");
  });

  it("[RTR-CACHE-1] frozen route arrays reuse compiled matchers across routers and stay bounded past variant limit", async () => {
    const frozen = Object.freeze([...routes]);
    // Exercise 6 distinct base variants (> MAX_MATCHER_VARIANTS = 4) and repeat hits on the same frozen routes.
    for (const base of ["", "/a", "/b", "/c", "/d", "/e", "", "/a"]) {
      const target = base === "" ? "/about" : `${base}/about`;
      const router = createRouter({
        routes: frozen,
        base,
        history: createMemoryHistory({ initialEntries: [target] }),
      });
      const outcome = await router.ready();
      expect(outcome.kind).toBe("success");
      expect(router.state.location()?.pathname).toBe(target);
      router.dispose();
    }
  });

  /** A frozen one-route tree whose component counts how often the router prepares the route. */
  function countedRoutes(): { routes: readonly RouteDefinition[]; prepared: () => number } {
    let reads = 0;
    const component = Object.defineProperty(() => "page", "preload", {
      get(): undefined {
        reads += 1;
        return undefined;
      },
    });
    return {
      routes: Object.freeze([
        defineRoute("/item", {
          component,
          validateSearch: (raw) => ({ page: Number(raw["page"] ?? 1) }),
          loaderDeps: (search) => search,
          loader: ({ deps }) => deps,
        }),
      ]),
      prepared: () => reads,
    };
  }

  async function loadItem(routes: readonly RouteDefinition[], page: number): Promise<unknown> {
    const router = createRouter({
      routes,
      features: [searchValidation(), loaderCache()],
      history: createMemoryHistory({ initialEntries: [`/item?page=${page}`] }),
    });
    await router.ready();
    const data = router.state.matches().at(-1)?.loaderData;
    router.dispose();
    return data;
  }

  it("[RTR-CACHE-2] routers over one frozen routes array prepare its routes once", async () => {
    const { routes: frozen, prepared } = countedRoutes();
    await loadItem(frozen, 1);
    const once = prepared();
    expect(once).toBeGreaterThan(0);
    await loadItem(frozen, 2);
    await loadItem(frozen, 3);
    expect(prepared()).toBe(once);
  });

  it("[RTR-CACHE-3] a routes array that is not frozen is prepared again by every router", async () => {
    const { routes: frozen, prepared } = countedRoutes();
    const open = [...frozen];
    await loadItem(open, 1);
    const once = prepared();
    await loadItem(open, 2);
    expect(prepared()).toBe(once * 2);
  });

  it("[RTR-CACHE-4] routers that share prepared routes never see each other's search or data", async () => {
    const { routes: frozen } = countedRoutes();
    const pages = Array.from({ length: 20 }, (_, at) => at + 1);
    const loaded = await Promise.all(pages.map((page) => loadItem(frozen, page)));
    expect(loaded).toEqual(pages.map((page) => ({ page })));
  });

  it("[RTR-CACHE-5] a cached tree does not let a later router skip the missing-feature check", async () => {
    const { routes: frozen } = countedRoutes();
    await loadItem(frozen, 1);
    expect(() => createRouter({ routes: frozen, features: [loaderCache()] })).toThrow(
      /validateSearch.*"search" feature/,
    );
    expect(() => createRouter({ routes: frozen, features: [searchValidation()] })).toThrow(
      /"loaders" feature/,
    );
    await expect(loadItem(frozen, 4)).resolves.toEqual({ page: 4 });
  });
});
