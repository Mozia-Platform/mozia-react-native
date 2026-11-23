<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/mozia-wordmark-panel.png">
    <img src=".github/assets/mozia-wordmark.png" alt="Mozia" width="320">
  </picture>
</p>

<p align="center">
  <strong>Your Backend. Your Database. Your Hosting.</strong>
</p>

<p align="center">React Native bindings for Mozia — a provider and hooks over `@mozia/js`.</p>

---

> **Availability.** Version **0.2.0**, for Mozia Core 1.0.0. **Not published to npm yet**: `npm install @mozia/react-native` will not resolve, and it needs `@mozia/js` **0.3.0**, which is not on npm either (npm's newest is 0.2.0, which predates Core 1.0).

Mozia React Native SDK for iOS and Android.

## Installation

Until both packages are released, install them from source tarballs (`npm pack` in each
repository):

```bash
npm install ./mozia-js-0.3.0.tgz ./mozia-react-native-0.2.0.tgz @react-native-community/netinfo
```

Requires Mozia Core 1.0.0, React 18 or later and React Native 0.72 or later. Development and
the test suite use React 18.3.1 and React Native 0.77.3; other versions in that range are not
tested.

`@react-native-community/netinfo` is required. `@mozia/js` depends on `pusher-js`, and
Metro resolves that to its React Native build, which imports netinfo. Without it the app
fails to bundle with `Unable to resolve module @react-native-community/netinfo`. It is a
native module, so install it in your app rather than expecting a transitive copy.

## Quick Start

```tsx
import { useEffect } from 'react';
import { MoziaProvider, useMozia } from '@mozia/react-native';

function App() {
  return (
    <MoziaProvider config={{ serverURL: 'https://your-mozia-server.com', appKey: 'your-public-client-key' }}>
      <MyScreen />
    </MoziaProvider>
  );
}

function MyScreen() {
  // useMozia() returns the client itself, not an object wrapping it.
  const mozia = useMozia();

  useEffect(() => {
    void (async () => {
      const { data } = await mozia.records.query(1, 1, { limit: 10 });
      console.log(data.length);
    })();
  }, [mozia]);

  return null;
}
```

## Key safety

`appKey` in a client application must be a **public** key type — `javascript_key`,
`client_key` or `dotnet_key`. Never ship a secret key (`rest_api_key`, `master_key`,
`webhook_key`, `file_key`): a key compiled into an app or served in a bundle can be read
from it, and secret keys carry write access to every record in the app.

A public key authorizes reads and realtime subscriptions **only on collections that have been
opened to public keys**. It can also list the collections it
is allowed to see. Nothing is open by default: a collection that has not been
granted `public_key_permissions.read` answers 404, the same answer it gives for a collection that
does not exist.

**Record writes and file uploads require an app-user session token** — sign the user in, then use
the session client — and those collections need `app_user_permissions` too. The server applies the
record ACL on top of both.

Grant access with `mozia collections permissions --app <id> --collection <id> --public-read`
(or `--app-user create,read`), or a `PUT /api/apps/{app}/collections/{id}` using a server-side key.

## Sessions

Pass the app user's token as `config.sessionToken`. When it changes — sign-in, sign-out — the
provider builds a new client, every `useMozia()` consumer receives it, and live queries
resubscribe with the new credentials. An inline `config={{...}}` with unchanged values does not
rebuild the client.

## Live queries (Beta)

> **Known issue (0.2.0 candidate):** with `@mozia/js` 0.3.0 as it stands, a live query fails in a
> React Native app with `TypeError: constructor is not callable` (the hook reports `status: 'error'`):
> pusher-js 8.5+ changed the exports of its React Native build. A fix in `@mozia/js` is required;
> see the CHANGELOG.

```tsx
<MoziaProvider
  config={{
    serverURL: 'https://your-mozia-server.com',
    appKey: 'your-public-client-key',
    sessionToken,
    reverbKey: 'your-reverb-app-key',
    reverbHost: 'reverb.your-server.com',
    reverbPort: 443,
    reverbSecure: true,
  }}
>
```

All four `reverb*` options are **required** for live queries: there is no default key, host,
port or scheme that matches a Core deployment. Without them the hook reports `status: 'error'`
with `error.code === 'REALTIME_NOT_CONFIGURED'` and sends nothing. Ask the server's operator
for the values (the Reverb app key is public).

```tsx
const { records, status, error } = useLiveQueryState(appId, 'posts', {
  where: { status: 'published' },
  onError: (e) => console.warn(e),
});
```

`useLiveQuery` returns only `records`. Both stream **changes**: load the current rows with
`mozia.records.query()` first. The subscription is released when the component unmounts or
the collection, query or client changes.

Realtime is Beta in Mozia Core 1.0 and needs a WebSocket server (Laravel Reverb) run by the
operator. Delivery is best effort and at most once, with no replay.

`status` means:

| `status` | Meaning |
|---|---|
| `'subscribing'` | Registering with the server, or registered but the realtime channel is not joined yet. No event can arrive. |
| `'subscribed'` | The channel is joined; events are delivered. |
| `'error'` | The subscription failed; `error` says why. |

A WebSocket outage (`REALTIME_TRANSPORT_UNAVAILABLE`) moves to `'error'` and comes back to
`'subscribed'` by itself when the socket reconnects and re-joins; events published during the
outage are lost, so reload with `records.query()` if that matters. Every other error — the
collection is not opened to this caller (404), the channel is refused (401/403), the server
dropped the subscription (`REALTIME_SUBSCRIPTION_EXPIRED`) — is final: remount or change the
query to subscribe again.

## API

- `MoziaProvider`, `useMozia`, `useLiveQuery`, `useLiveQueryState`
- `useMozia()` returns the `@mozia/js` client: auth, records, files and live queries, exactly
  as documented there. `config.timeoutMs` (optional) aborts a request with no answer in time.

### Not available from an app in Core 1.0

Push, installations and Cloud Functions require a server key and are not available to client
SDKs in Mozia Core 1.0. `mozia.push.send`, `mozia.push.register` and `mozia.functions.invoke`
remain for source compatibility but are deprecated: they reject immediately with a
`MoziaError` coded `CLIENT_UNSUPPORTED` (status `0`) and send no request. Never ship a server
key in an app to get around this; call those routes from your own server.

### Errors

Every failure is a `MoziaError` with `status`, `code`, `message`, `errors` and `retryAfter`
(see `@mozia/js`). `status` is `0` when no HTTP answer was involved: `NETWORK_ERROR`,
`TIMEOUT`, `CLIENT_UNSUPPORTED`, `REALTIME_NOT_CONFIGURED`, and `INVALID_ARGUMENT` for an app,
collection, record or file id that is not a positive integer.

### Files on React Native

`mozia.files.upload` takes the `{ uri, name, type }` reference a document or image picker
returns, or a `Blob`. React Native's networking cannot send a `Blob` inside multipart form data
(on Android the request fails with `NETWORK_ERROR`), so on React Native this package reads a
`Blob` into a base64 `data:` URI and sends it as a `{ uri, name, type }` part. That holds the
whole file in memory during the upload; for large files pass the picker's reference. `type` is
required (Android refuses a file part without one): a reference without it is refused with
`INVALID_ARGUMENT` and nothing is sent.

```ts
await mozia.files.upload(appId, { uri: asset.uri, name: asset.fileName, type: asset.mimeType });
const blob = await mozia.files.download(appId, fileId); // read it with FileReader
```

Upload (both forms), download and a missing file's 404 were verified on an Android emulator
(API 35, release build, Hermes) against Core 1.0.0; see Development. Not verified on iOS.

## Development

The test suite needs Node 24 (`.nvmrc`); Node 22.18 has a `mock.module` defect that leaves the
real `pusher-js` in place, and Node 20 cannot run it. Until `@mozia/js` 0.3.0 is on npm the
lockfile cannot be regenerated and `npm ci` does not apply; install against a locally packed
`@mozia/js` instead, which changes neither `package.json` nor the lockfile:

```bash
scripts/use-local-mozia-js.sh ../mozia-js/mozia-js-0.3.0.tgz
npm run typecheck && npm test
```

CI runs the same against `ci/prepublish/mozia-js-0.3.0.tgz`, a sha256-pinned copy of the
`@mozia/js` 0.3.0 candidate that is removed once 0.3.0 is on npm. `scripts/metro-bundle-check.sh`
also bundles a fresh React Native 0.77.3 app with Metro, compiles the bundles to Hermes bytecode
and runs the SDK against React Native's own `URLSearchParams`.

`scripts/android-app-e2e.sh` builds a real React Native 0.77.3 release app (`fixtures/android-app`:
New Architecture, Hermes, bundle compiled to bytecode and embedded), installs it on an Android
emulator and runs an in-app test against a disposable Mozia Core: provider, auth, queries with
parameters, errors, realtime through the hook, file upload and download. CI runs it on demand
(the `android-app` workflow, with an approval).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
