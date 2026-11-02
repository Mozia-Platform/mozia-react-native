# Changelog

All notable changes to `@mozia/react-native` are documented here. Pre-1.0, a breaking change bumps
the **minor** version.

## [0.2.0] — unreleased

**Not published.** Requires `@mozia/js@0.3.0`, which is itself unpublished — see the release order
below.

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

### Added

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

`npm run typecheck` still passes today, because the `onError` property is attached through a
narrow cast for exactly this window.

### Not breaking

`useLiveQuery` still returns `MoziaRecord[]`. Existing call sites compile and behave as before,
except that a failure is now reported instead of swallowed.
