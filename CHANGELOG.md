# Changelog

## 1.4.1

### Changed

- Released at 1.4.1 with the other packages. No change to this package.

## 1.4.0

### Changed

- Routers made from the same frozen routes array share the prepared routes, not only the compiled matcher, so a server does not prepare every route again for each request.
- Loader cache keys cost less than half as much to build, with the same text as before (`[KEY-DEPTH-1]`), and matching a path allocates no functions.

### Fixed

- `useBlocker` and `useBeforeLeave`: a Back that nothing holds happens at once. The browser dropped it, and the next Back was not offered to the blockers (`[RTR-AUD-01]` to `[RTR-AUD-05]`).
- After a guard redirects a Back, a Forward or the first load, the URL names the page on the screen, also when that page does not exist (`[RTR-AUD-06]`).
- A navigation to an unknown page that a blocker holds resolves as `blocked`, not `notFound` (`[RTR-AUD-07]`).

## 1.3.0

### Changed

- Faster route matching and navigation: deterministic lazy-stack trie search, single-pass `splitPathname`, ASCII/percent-decode fast paths, bounded frozen-route matcher caching (4 variants), and verified-matcher conflict skip on repeat SSR routers.

## 1.2.0

### Changed

- Released at 1.2.0 with the other packages. No change to this package.

## 1.1.2

### Changed

- Released at 1.1.2 with the other packages. No change to this package.

## 1.1.1

### Changed

- `oxc-parser` 0.158 (was 0.153).

### Fixed

- The route announcer leaves a replace that changes only the query alone (a filter or a search written into the URL): nothing is announced and focus stays on the control the reader used. A push to a new query is still announced.

## 1.1.0

### Changed

- Released at 1.1.0 with the other packages. No change to this package.

## 1.0.6

### Added

- `createRouter({ routePath })` matches the routes against another path than the one in the address bar: it maps the path of the location (without the base) to a path of the route tree. The location, links, `navigate` and the history keep the visible path. For an app that serves several hosts from one route tree, where a server middleware rewrites each host into a private folder. `mapMatcher(matcher, routePath)` is the same for a matcher of `@shadow-js/router/core`.

## 1.0.5

### Fixed

- `<A>` runs the caller's `onMouseEnter`, `onMouseLeave`, `onFocus` and `onTouchStart` handlers, and an `onClick` given as a listener object.

## 1.0.4

### Changed

- Released at 1.0.4 with the other packages, which share one version. No change to this package.

## 1.0.3

### Fixed

- `resolveSameOrigin` collapses leading slashes left by dot segments (`/.//host`, `/%2e//x`, `/./\x`) so the result is always a same-origin path, and `unsafeHref` refuses that shape.
- The `useSearchParams` setter merges into the current query, so `setParams({ a: 3 })` on `?a=1&b=2` gives `?a=3&b=2`.
- `useBlocker` returns to `idle` when a later navigation replaces the held one and gets through.
- With a base path and a trailing-slash policy of `always` or `preserve`, a target keeps its slash under the base (the root becomes `/app/`).
- A malformed path (`/%zz`, `/a//b`) commits like an unmatched one: the not-found UI renders and `navigate` moves the URL.
- A native fragment navigation is adopted as a new history entry, so Back and Forward work after a `#fragment` click.
- `invalidate()`, `reload` and `hydrate` wait for a navigation in flight instead of canceling it.
- A percent-encoded byte order mark (`/%EF%BB%BF`) is no longer dropped from a path segment.
- Seeded loader data dated after the client's clock is read as loaded now, so it expires after `staleTime`.

## 1.0.2

### Fixed

- A loader that failed is refetched at the next visit instead of being served as fresh data for the rest of `staleTime`.
- A load that an `invalidate` overtook lands as stale, and a reload no longer joins it.
- `navigate`, `preload`, `invalidate`, `ready` and `href` run untracked, and blockers run their predicates untracked, so an effect that navigates no longer subscribes to what `beforeLoad` or a blocker reads.
- Destroying a router with a visible pending UI no longer leaves its minimum-display timer running.
- A preload no longer leaves a listener on the caller's `AbortSignal`.
- `useSearchParams` reads queries up to the router's `maxSearchLength` instead of the 4096 default.
- A `%2e` or `%2E` dot segment in a navigation target is resolved like `.` and `..`, as the browser does, so the router's location matches the address bar.
- `<A>` is active at the same page written in another case when the router ignores case.
- A prefetch task that throws synchronously is reported to the router's error handler.
- `redirect(to, { replace })` (and the object form's `replace`) is honored by the navigator: `true` replaces the current entry and `false` pushes, whichever the redirected navigation did. Without it the navigation keeps its own mode; the documentation now says so.
- `buildPath` and `buildPathFromParams` throw a `RangeError` for a param value (or splat piece) of `.` or `..`, which a browser collapses into another page.

## 1.0.1

### Changed

- Released at 1.0.1 with the other packages, which share one version. No change to this package.

## 1.0.0

### Added

- Typed routes, parameters and links with one shared client/server matcher.
- A navigation requests the lazy UI chunk of every matched route when its loaders start, so the code and the data arrive together (the cost of a navigation is the slower of the two, not their sum).
- Optional loader caching, search validation, blockers, scroll restoration, head management and error UI.
- Server hydration and independent nested routers with preserved layout depth.
- `prefetch()` (`@shadow-js/router/prefetch`): link prefetch strategies `"none"`, `"intent"`, `"viewport"` and `"render"` per link
  (`<A preload>`) or as a router default, with a first-in first-out concurrency cap, data-saver and slow-network rules,
  idle scheduling, one shared `IntersectionObserver` per document, and warming of the lazy component chunks of the target routes.
  `router.preload(to, { signal })` accepts an `AbortSignal` that releases the preload.
- `@shadow-js/router/prefetch-report`: `createPrefetchReport()` for `prefetch({ report })` records the loads that started, finished or were canceled, the links that were skipped and why, and the navigations that used a prefetched target, with `summary()` (counts and hit rate per strategy) and `summarizePrefetch(events)`.
- View transitions: `viewTransition: false` on `navigate` and `<A viewTransition={false}>` opts one navigation out; where the
  browser supports transition types, transitions are typed `forward`, `back` or `replace`; a commit during a running
  transition applies at once, a superseded commit is dropped, and disposing the router skips the running transition.
- Vite 7.0 and newer are supported next to Vite 8 (peer range `^7.0.0 || ^8.0.0`).
