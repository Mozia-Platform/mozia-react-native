# Changelog

## 0.4.0

- Push notifications: native token lifecycle helper + installation self-management, forwarded to Core 1.3.0 via the JS client. Requires @mozia/js ^0.5.0.

> **Push notifications ship as BETA / experimental.** Real-device APNs/FCM delivery has not been
> independently verified. `provider_accepted` means the provider accepted the request, not that the
> device received the notification; duplicate delivery is possible and there is no exactly-once
> guarantee. Push is not production-stable in this release.


All notable changes to `@mozia/react-native` are documented here. Pre-1.0, a breaking change bumps
the **minor** version.

## [Unreleased]

For **Mozia Core 1.3.0** push notifications. Depends on the unreleased `@mozia/js` candidate (the one
that adds session-scoped `installations`); `package.json` is unchanged, and the candidate is pinned
for dev/CI via `scripts/use-js-candidate.mjs`. Version not finalized. Release order: `@mozia/js`
first, then `@mozia/react-native`. Nothing published, tagged or bumped.

### Added

- **Client push-token lifecycle, no server key.** `usePushToken(deviceToken, { appId, deviceType,
  pushType })` React hook and the framework-agnostic `MoziaPushTokenManager` /
  `createPushTokenManager`. They keep *this device's own* installation in sync with the current
  app-user session: register on login, rotate in place on a token refresh, re-register on account
  switch, and clean up on logout. Concurrent token-refresh callbacks are serialized and coalesced,
  and a result whose session changed mid-flight is discarded so a stale callback can never bind a
  token to the wrong account. The SDK never logs the raw token.
- Re-exports `SelfInstallationParams`, `SelfInstallationMetadata`, `PushInstallation`, `DeviceType`
  and `PushProvider` from `@mozia/js` for React Native consumers.
- `scripts/use-js-candidate.mjs`: reproducible dev/CI pin to the exact `@mozia/js` candidate commit
  (builds, packs, installs `--no-save`); the released `package.json` keeps the published range.

### Unchanged / notes

- **The app owns native push setup.** The SDK requests no permissions, initializes no Firebase,
  registers no remote notifications and presents nothing. It adds no Firebase/Expo dependency and
  changes no entitlements. README has Android (FCM) and iOS (APNs) examples.
- Privileged push **sending** stays server-side: `mozia.push.send` / `mozia.push.register` remain
  `CLIENT_UNSUPPORTED`, and `MoziaServer` is intentionally **not** re-exported for mobile.
- A push token is possession, not ownership: re-registering a token owned by another logged-in user
  is refused by Core (`INSTALLATION_OWNERSHIP_CONFLICT`, 409) and surfaced through `onError`.

## [0.3.0] — 2026-11-30

For Mozia Core 1.2.0. Minimum compatible Mozia Core: **1.1.2** (qualified against 1.2.0). Release prepared at the source
level; runtime qualification runs in CI at publish.

**Ordering.** Requires `@mozia/js` 0.4.0, which is **not on npm yet**. `package.json` declares
`^0.4.0`. `package-lock.json` is left resolving 0.3.0 and is regenerated at publish time against
the published `@mozia/js` 0.4.0 (`npm install @mozia/js@^0.4.0`). Until then the CI `checks` job
stops at its "Is the declared @mozia/js on the registry" step, by design, so do not push this
before JS 0.4.0 is out.

### Breaking

- **`@mozia/js` `^0.3.0` → `^0.4.0`.** From it: `records.create`, `update` and `patch` resolve to
  `MoziaRecord | MoziaRecordReceipt`, and list-shaped `data` arrives as an object (REST and the
  records `useLiveQuery` / `useLiveQueryState` hold).

### Added

- Re-exports `isReadable`, `MoziaRecordReceipt` and `RecordWriteResult` from `@mozia/js`.

## [0.2.0] — 2026-11-25

Published to npm. Requires `@mozia/js@0.3.0`, which is on npm (2026-11-25).

**Verification.** The source is verified (typecheck and `npm test` with `@mozia/js` 0.3.0 from
npm, Node 24), and a release app runs it on an Android emulator against Core 1.0.0: CI workflow
`android-app`, 19/19 in-app steps including live queries, plus the Node live suite.
`@mozia/js@0.3.0` is published; its `dist/` is byte-identical to the `863e1d8` candidate this was
first verified with, and the lockfile resolves it from the registry (see Lockfile). Not run on
iOS (simulator or device).

Live queries in a React Native app needed a fix in `@mozia/js` (mozia-js `ee9346f`, in the
`863e1d8` candidate): it took `m.default` of `import("pusher-js")`, and pusher-js 8.5+ ships a
React Native build exporting `{ Pusher }`, so on the emulator every subscription failed with
`TypeError: constructor is not callable`. Found by the emulator run.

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

`package-lock.json` is regenerated against the published `@mozia/js@0.3.0` (registry integrity
`sha512-8D2mQm…`), with strict peer resolution (`npm_config_legacy_peer_deps=false`) and the
Node 24.12.0 / npm 11.6.2 of the CI image. The only version change is `@mozia/js` 0.2.0 → 0.3.0;
the test dependencies and the netinfo peer are added; nothing is removed or upgraded. It records
no `file:` path. The vendored pre-publication candidate (`ci/prepublish`), its CI jobs and
`scripts/use-local-mozia-js.sh` are removed.

In the regenerated lockfile `react-native` is a peer and its build tooling (Metro and its
dependencies) is no longer marked dev, so `npm audit --omit=dev` in this repository audits React
Native: Metro's `image-size` 1.2.1 has two high advisories (GHSA-5p2g-fcmc-qvqq,
GHSA-w3rx-r6r6-pgpr; no fixed 1.x). CI's production audit therefore audits what an app installs
from this package (the packed tarball and its dependencies, without peers), and reports the
repository-tree audit for information.

### Not breaking

`useLiveQuery` still returns `MoziaRecord[]`. Existing call sites compile and behave as before,
except that a failure is now reported instead of swallowed.
