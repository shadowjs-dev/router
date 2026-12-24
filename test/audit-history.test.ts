import { describe, expect, it } from "vitest";
import {
  type BrowserHistory,
  createBrowserHistory,
  createMemoryHistory,
  type Transition,
} from "../src/core/history";
import { defineRoute, redirect } from "../src/index";
import { FakeWindow } from "./support/fake-window";
import { rig, settle } from "./support/rig";

const syncFlush = { scheduleFlush: (run: () => void): void => run() } as const;

/** A browser history on `/c`, after `/a` and `/b`, in a window that drops opposite traversals as Chromium does. */
function onThirdPage(): { win: FakeWindow; history: BrowserHistory; pops: string[] } {
  const win = new FakeWindow("/a", null);
  win.dropsOpposites = true;
  const history = createBrowserHistory(win, syncFlush);
  history.push("/b");
  history.push("/c");
  const pops: string[] = [];
  history.listen((update) => {
    if (update.action === "POP") pops.push(update.location.pathname);
  });
  return { win, history, pops };
}

describe("[RTR-AUD-01] a back that the blockers allow", () => {
  it("happens at once, without a second traversal, and the next one is offered too", () => {
    const { win, history, pops } = onThirdPage();
    const asked: string[] = [];
    history.block((transition) => {
      asked.push(transition.location.pathname);
      transition.proceed();
    });
    history.back();
    win.runAllTraversals();
    expect(history.location.pathname).toBe("/b");
    expect(win.position).toBe(1);
    history.back();
    win.runAllTraversals();
    expect(history.location.pathname).toBe("/a");
    expect(win.position).toBe(0);
    expect(asked).toEqual(["/b", "/a"]);
    expect(pops).toEqual(["/b", "/a"]);
    expect(win.traversals).toEqual([-1, -1]);
    history.destroy();
  });

  it("[RTR-AUD-02] one that is allowed right after it was held waits for the revert", () => {
    const { win, history, pops } = onThirdPage();
    let held: Transition | undefined;
    history.block((transition) => {
      held = transition;
    });
    history.back();
    win.runNextTraversal();
    // The revert is on its way: the answer comes before its popstate.
    expect(win.pendingTraversals).toBe(1);
    held?.proceed();
    win.runAllTraversals();
    expect(history.location.pathname).toBe("/b");
    expect(win.position).toBe(1);
    expect(pops).toEqual(["/b"]);
    history.destroy();
  });

  it("[RTR-AUD-03] an allowed back that never arrives does not let a later one pass unasked", () => {
    const { win, history } = onThirdPage();
    const asked: number[] = [];
    let held: Transition | undefined;
    history.block((transition) => {
      asked.push(transition.location.index);
      held = transition;
    });
    history.back();
    win.runAllTraversals();
    held?.proceed();
    // The user presses Forward and Back while the traversal waits; the browser drops the first one.
    history.forward();
    expect(win.pendingTraversals).toBe(0);
    history.go(-2);
    win.runAllTraversals();
    history.back();
    win.runAllTraversals();
    expect(asked).toEqual([1, 0, 1]);
    expect(history.location.index).toBe(2);
    expect(win.position).toBe(2);
    history.destroy();
  });

  it("[RTR-AUD-04] a blocker that navigates instead starts from the page the user is on", () => {
    const { win, history } = onThirdPage();
    const release = history.block(() => {
      release();
      history.push("/saved");
    });
    history.back();
    win.runNextTraversal();
    expect(history.location.pathname).toBe("/saved");
    expect(history.location.index).toBe(3);
    history.destroy();

    const memory = createMemoryHistory({ ...syncFlush, initialEntries: ["/a", "/b", "/c"] });
    const releaseMemory = memory.block(() => {
      releaseMemory();
      memory.push("/saved");
    });
    memory.back();
    expect(memory.location.pathname).toBe("/saved");
    memory.back();
    expect(memory.location.pathname).toBe("/c");
  });

  it("[RTR-AUD-05] a blocker that throws leaves the browser where it was", () => {
    const { win, history } = onThirdPage();
    history.block(() => {
      throw new Error("guard failed");
    });
    history.back();
    expect(() => win.runNextTraversal()).toThrow("guard failed");
    win.runAllTraversals();
    expect(win.position).toBe(2);
    expect(history.location.pathname).toBe("/c");
    history.destroy();
  });
});

describe("[RTR-AUD-06] the URL names the page a guard redirected to", () => {
  const signedIn = { value: true };
  const routes = [
    defineRoute("/", {}),
    defineRoute("/login", {}),
    defineRoute("/account", {
      beforeLoad: () => {
        if (!signedIn.value) throw redirect("/login");
      },
    }),
    defineRoute("/gone", {
      beforeLoad: () => {
        throw redirect("/nowhere");
      },
    }),
  ];

  it("after Back", async () => {
    signedIn.value = true;
    const { router } = rig(routes, { memory: true });
    await router.navigate("/account");
    await router.navigate("/");
    signedIn.value = false;
    const { index } = router.history.location;
    router.history.back();
    await settle();
    expect(router.state.location()?.pathname).toBe("/login");
    expect(router.history.location.pathname).toBe("/login");
    expect(router.history.location.index).toBe(index - 1);
    router.history.forward();
    await settle();
    expect(router.state.location()?.pathname).toBe("/");
    router.dispose();
  });

  it("the blockers that allowed the Back are not asked about the redirect", async () => {
    signedIn.value = true;
    const { router } = rig(routes, { memory: true });
    await router.navigate("/account");
    await router.navigate("/");
    signedIn.value = false;
    const asked: string[] = [];
    router.history.block((transition) => {
      asked.push(`${transition.action} ${transition.location.pathname}`);
      transition.proceed();
    });
    router.history.back();
    await settle();
    expect(asked).toEqual(["POP /account"]);
    expect(router.history.location.pathname).toBe("/login");
    router.dispose();
  });

  it("on the first load, also when the target does not exist", async () => {
    const { router } = rig(routes, { memory: true, url: "/gone" });
    await router.ready();
    expect(router.state.location()?.pathname).toBe("/nowhere");
    expect(router.history.location.pathname).toBe("/nowhere");
    router.dispose();
  });

  it("[RTR-AUD-07] a blocked navigation to an unknown page is blocked, not notFound", async () => {
    const { router } = rig(routes, { memory: true });
    await router.ready();
    router.history.block(() => undefined);
    expect((await router.navigate("/unknown")).kind).toBe("blocked");
    expect(router.state.location()?.pathname).toBe("/");
    expect(router.history.location.pathname).toBe("/");
    router.dispose();
  });
});
