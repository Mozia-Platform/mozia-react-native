# Changelog

All notable changes to `@mozia/react-native` are documented here. Pre-1.0, a breaking change bumps
the **minor** version.

## [0.2.0] — unreleased

**Not published.** Requires `@mozia/js@0.3.0`, which is itself unpublished — see the release order
below.

**Release blockers — not test failures.** The source is verified (typecheck and `npm test`
against `@mozia/js` built from source). What stands between it and a release is outside the
code: `@mozia/js@0.3.0` must be published; this package's lockfile must then be regenerated (see
Lockfile); the licensing decision (the README still says MIT, LICENSE and package.json say
Apache-2.0); and GitHub Actions, which currently refuses to start jobs for billing reasons, so
CI has not run this branch.

### Fixed

- **A refused live-query subscription no longer looks like an empty collection.** `useLiveQuery`
  had no `.catch()` and `UseLiveQueryOptions` had no error channel, so a failure became an
  unhandled rejection and the hook returned `[]` forever. It now reports through `onError`, or
  `console.error` when none is given, naming the collection permission fields that are the usual
  cause.
- **Channel-level denials are reported too.** The SDK raises those on its own `onError` callback
  *after* the subscribe promise has resolved — a grant revoked while the app is running, or an
  expired session. The hook never passed that callback, so it sat at `status: 'subscribed'` with an
  empty list. This is the case that matters in production, and it needs `@mozia/js@0.3.0`.
- The unsubscribe handle is released when the effect is torn down while subscribe is in flight,
  which leaked a subscription on every StrictMode double-mount.
- Handler callbacks are stored in a ref assigned from an effect rather than during render.

- **`MoziaProvider` accepts the realtime options** (`reverbKey`, `reverbHost`, `reverbPort`,
  `reverbSecure`). Its `config` was typed `MoziaConfig`, so passing them did not compile and
  `useLiveQuery` could not be pointed at a WebSocket server; changing them now rebuilds the
  client too.
- **`status` reflects realtime readiness, and recovers from an outage.** It became `'subscribed'`
  as soon as the server registered the subscription, before the WebSocket channel was joined —
  so a screen could show "live" with nothing able to arrive — and a WebSocket outage left it at
  `'error'` for good even after the socket reconnected. It now stays `'subscribing'` until the
  channel is joined (`onReady`, `@mozia/js` 0.3.0) and returns to `'subscribed'`, clearing
  `error`, when the channel is re-joined after a transport outage. Refusals and expiries stay
  final.
- **A failed release no longer surfaces as an unhandled promise rejection.** Unmounting
  unsubscribes over REST, and that call fails once the session is signed out. The rejection is
  now dropped; the server expires an abandoned subscription itself.

### Added

- Provider and hook tests (`npm test`): 17 cases rendered with `react-test-renderer` against
  the real `@mozia/js`, with only `fetch` and `pusher-js` replaced. They cover session
  propagation, callback freshness, resubscription, unmount and in-flight cancellation,
  StrictMode, readiness and outage recovery, and every failure path. Not a device or server test.
- `DeviceInfo` is re-exported, alongside the corrected `SignupParams` and `LoginParams` from
  `@mozia/js` 0.3.0. Signup previously returned 422 on every call from every platform.
- Compile-time contract assertions in `test/signup-contract.types.ts`, and `tsconfig.json` now
  includes `test/` — without that the file was never typechecked and the assertions were vacuous.
- `useLiveQueryState(appId, collection, options)` returning `{records, error, status}`, for screens
  that need to render a failure rather than an empty list.
- `UseLiveQueryOptions.onError`.
- Exported types: `UseLiveQueryOptions`, `LiveQueryState`, `LiveQueryStatus`.

### Changed

- **`@mozia/js` dependency moves to `^0.3.0`** and the peer range to `>=0.3.0`. This is not
  cosmetic: npm's caret rule for `0.x` means `^0.2.0` does **not** match `0.3.0`, so without this
  change the package would keep resolving the published `0.2.0`, which has no `onError` and would
  leave channel denials silent.
- `useLiveQuery` clears its records when the collection or query changes. Previously the previous
  collection's records persisted across the change.

### Lockfile

`package-lock.json` still resolves `@mozia/js@0.2.0` and is **deliberately not regenerated**: it
cannot be, because `0.3.0` is not on npm yet. Until it is, `npm ci` in this package fails with
`notarget No matching version found for @mozia/js@^0.3.0`. Regenerate the lockfile as the first
step after `@mozia/js@0.3.0` publishes, before this package is released.

Neither `npm run typecheck` nor `npm test` can run from the lockfile until then: install the
source-built `@mozia/js` tarball with `npm install --no-save`, as CI does. The `onError` cast
that kept the typecheck passing against `0.2.0` is gone, since `0.2.0` is no longer accepted.

### Not breaking

`useLiveQuery` still returns `MoziaRecord[]`. Existing call sites compile and behave as before,
except that a failure is now reported instead of swallowed.
