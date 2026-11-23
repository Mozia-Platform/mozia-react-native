# Changelog

All notable changes to `@mozia/react-native` are documented here. Pre-1.0, a breaking change bumps
the **minor** version.

## [0.2.0] — unreleased

**Not published.** Requires `@mozia/js@0.3.0`, which is itself unpublished — see the release order
below.

**Release blockers.** The source is verified (typecheck and `npm test` against a locally packed
`@mozia/js` 0.3.0, Node 24), and a release app runs it on an Android emulator against Core 1.0.0
(CI workflow `android-app`). What stands between it and a release:

- **Live queries do not work in a React Native app with the `@mozia/js` 0.3.0 candidate.** On the
  emulator every subscription fails with `TypeError: constructor is not callable`. `@mozia/js`
  loads pusher-js with `import("pusher-js").then((m) => m.default)`; pusher-js 8.5.0 and later
  (8.6.0 is what `^8.4.0` installs) ship a React Native build whose exports are `{ Pusher }`, so
  under Metro `m.default` is that object, not the class. It must be fixed in `@mozia/js` (take
  `m.default` when it is a function, else `m.default?.Pusher ?? m.Pusher`); with that one line
  changed, subscribe, event delivery and release on unmount pass on the emulator. Node is not
  affected (pusher-js's Node build is the class).
- `@mozia/js@0.3.0` must be published; this package's lockfile must then be regenerated (see
  Lockfile) and CI run from it.
- Not run on iOS (simulator or device).

### Fixed

- **`files.upload` works on React Native.** It took only a `Blob`, as in `@mozia/js`, and React
  Native's networking cannot send a Blob inside multipart form data: on an Android emulator
  (release build, Hermes) every upload failed with `NETWORK_ERROR` ("Unrecognized FormData part."
  in React Native's Android networking module). The package's `Mozia` is now the `@mozia/js`
  client with `files.upload` adapted: it accepts a `{ uri, name, type }` file reference (what
  pickers return) and, on React Native, sends a `Blob` as a base64 `data:` URI part. A reference
  without a `uri` or `type` is refused locally with `INVALID_ARGUMENT`. `withSession` returns the
  same adapted client, and `instanceof` the `@mozia/js` `Mozia` still holds. The README said the
  opposite (Blob only, references not accepted) and is corrected.
- **`records.query` with parameters works on React Native** (with the `@mozia/js` 0.3.0
  candidate). React Native's global `URLSearchParams` is a partial class whose `set()` throws
  `URLSearchParams.set is not implemented`, and `@mozia/js` used `set()`: every
  `mozia.records.query()` with `where`, `order`, `limit`, `skip`, `cursor` or `includeTotal` threw
  in an app. The unit suite runs on Node's complete `URLSearchParams` and could not see it; the
  Metro check now runs the SDK against React Native 0.77.3's own class
  (`fixtures/metro-consumer/rn-globals-check.js`).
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

- Provider and hook tests (`npm test`): 23 cases (17 originally) rendered with `react-test-renderer` against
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

### Breaking (from `@mozia/js` 0.3.0)

- **Live queries need all four Reverb options** (`reverbKey`, `reverbHost`, `reverbPort`,
  `reverbSecure`) on the provider `config`. Without them `useLiveQueryState` reports
  `status: 'error'` with `REALTIME_NOT_CONFIGURED` and nothing is sent; `@mozia/js` no longer
  invents a key (`'mozia'`) or port (6001).
- **`push.*` and `functions.invoke` reject locally** with `CLIENT_UNSUPPORTED` (status `0`) and
  send no request: they require a server key, which an app must never hold.
- **Ids must be positive integers.** A slug or collection name where an id is expected rejects
  with `INVALID_ARGUMENT` before any request.

### Changed

- **`@mozia/js` is declared once, as a dependency `^0.3.0`.** It was also a peer dependency
  (`>=0.3.0`); npm installs the dependency and treats the peer as satisfied by it ("Removing
  peerDependencies.@mozia/js in favor of dependencies.@mozia/js"), and the open `>=` range would
  have accepted a future breaking `0.4.0`. The move from `^0.2.0` is not cosmetic: npm's caret rule
  for `0.x` means `^0.2.0` does **not** match `0.3.0`.
- `MoziaProvider` rebuilds the client when `timeoutMs` changes (a new `@mozia/js` 0.3.0 option);
  it was missing from the values the client is memoised on.
- The `@mozia/js` 0.3.0 types `FileAcl`, `FileUploadOptions`, `RecordAcl`, `RecordFieldAccess`,
  `RecordWriteOptions` and `DeleteResponse` are re-exported.
- `NOTICE`, `author`, `repository`, `homepage`, `bugs`, `publishConfig.access` and a
  `react-native` entry in `package.json`; the tarball ships `LICENSE` and `NOTICE`. `.nvmrc` pins
  Node 24 for development.
- The README names Mozia Core 1.0.0 (not the deleted `v1.0.0-rc1` tag) and has one availability
  note instead of two.

### Changed (earlier in 0.2.0)

- **`@mozia/js` dependency moves to `^0.3.0`**. This is not
  cosmetic: npm's caret rule for `0.x` means `^0.2.0` does **not** match `0.3.0`, so without this
  change the package would keep resolving the published `0.2.0`, which has no `onError` and would
  leave channel denials silent.
- `useLiveQuery` clears its records when the collection or query changes. Previously the previous
  collection's records persisted across the change.

### Lockfile

`package-lock.json` still resolves `@mozia/js@0.2.0` and is **deliberately not regenerated**: it
cannot be, because `0.3.0` is not on npm yet. Until it is, `npm ci` in this package fails (the
lockfile is `main`'s: it predates `@mozia/js` 0.3.0 and the test dependencies). Regenerate it as
the first step after `@mozia/js@0.3.0` publishes — with strict peer resolution
(`npm_config_legacy_peer_deps=false`) and the Node/npm the CI image uses — before this package is
released. The lockfile must never record a `file:` path.

Until then, `scripts/use-local-mozia-js.sh <mozia-js-0.3.0.tgz>` installs against a locally packed
`@mozia/js` with `npm install --no-save`, which changes neither `package.json` nor the lockfile.
CI does the same with `ci/prepublish/mozia-js-0.3.0.tgz`, the `@mozia/js` 0.3.0 release candidate
packed from the mozia-js review branch and pinned by sha256 in `.circleci/config.yml`
(`prepublish-checks`, `prepublish-metro`). It is **temporary**: remove it and those jobs once
`0.3.0` is on npm and the lockfile is regenerated. It is never part of the published package.

### Not breaking

`useLiveQuery` still returns `MoziaRecord[]`. Existing call sites compile and behave as before,
except that a failure is now reported instead of swallowed.
