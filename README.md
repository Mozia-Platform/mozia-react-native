> **CI-ONLY BRANCH `ci/rn-qualify-js-candidate-01`: NEVER MERGE, NEVER RELEASE.**
> An orphan commit with no history shared with `main` (GitHub cannot open a pull request from it,
> and `git merge` refuses unrelated histories). It runs the React Native code of `fd5f033`
> (`fix/core-1.1.2-compat-01`) against the unpublished `@mozia/js` 0.4.0 candidate vendored in
> `ci/prepublish/` (see `ci/prepublish/SOURCE.txt`). The release path is unchanged: publish
> `@mozia/js` 0.4.0, regenerate `package-lock.json` on `fix/core-1.1.2-compat-01`, run its
> `rn-checks`. Delete this branch after qualification.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/mozia-wordmark-panel.png">
    <img src=".github/assets/mozia-wordmark.png" alt="Mozia" width="320">
  </picture>
</p>

<h1 align="center">Mozia React Native SDK</h1>

<p align="center">
  A provider and hooks for using Mozia Core from React Native apps.<br>
  <strong>Your Backend. Your Database. Your Hosting.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@mozia/react-native"><img src="https://img.shields.io/npm/v/@mozia/react-native?color=0157FB&label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-051A47" alt="License: Apache-2.0"></a>
</p>

`@mozia/react-native` wraps the [JavaScript SDK](https://github.com/Mozia-Platform/mozia-js)
for React Native. It gives you:
- `MoziaProvider` and `useMozia()`, for one client per app;
- live-query hooks for realtime record changes;
- a file upload that accepts what image and document pickers return.

Everything else (auth, records, files, errors) is the `@mozia/js` client unchanged. With Mozia
Core 1.1.2, that includes the write receipt (a create or update the caller may not read back
resolves to `{ id, app_id, collection_id, readable: false, created_at, updated_at }`, with no
`data`; narrow with `isReadable`) and list-shaped `data` turned into objects. See the
[`@mozia/js` README](https://github.com/Mozia-Platform/mozia-js#readme).

| | |
|---|---|
| **Version** | `0.2.0` on npm, with `@mozia/js` 0.3.0 |
| **Mozia Core** | 1.0.0 or later (Core 1.1.0 adds no client-facing changes) |
| **React Native** | 0.72 or later, React 18 or later (tested with React Native 0.77.3, React 18.3.1) |
| **Platforms** | Android verified on an emulator; **not yet run on iOS** |
| **Realtime** | Beta: needs a Laravel Reverb server next to Core |

## Quick start

**1. Install** the SDK, the JavaScript SDK it builds on, and netinfo:

```bash
npm install @mozia/react-native@^0.2.0 @mozia/js@^0.3.0 @react-native-community/netinfo
```

`@react-native-community/netinfo` is required. `pusher-js`, which realtime uses, resolves under
Metro to its React Native build, and that build imports netinfo. It's a native module, so install
it in your app; without it, bundling fails with `Unable to resolve module`.

**2. Wrap your app** with a **public** client key from the Mozia Dashboard, then sign in and
query:

```tsx
import { useEffect, useState } from 'react';
import { Button, FlatList, Text } from 'react-native';
import { MoziaProvider, useMozia, type MoziaRecord } from '@mozia/react-native';

const APP_ID = 1;
const POSTS = 3; // a collection ID

export default function App() {
  const [sessionToken, setSessionToken] = useState<string>();

  return (
    <MoziaProvider
      config={{ serverURL: 'https://mozia.example.com', appKey: 'mz_client_…', sessionToken }}
    >
      {sessionToken ? <Posts /> : <SignIn onSignedIn={setSessionToken} />}
    </MoziaProvider>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const mozia = useMozia();

  const signIn = async () => {
    const { data } = await mozia.auth.login(APP_ID, {
      email: 'ada@example.com',
      password: 'correct horse battery staple',
    });
    onSignedIn(data.session_token); // also keep it in your app's secure storage
  };

  return <Button title="Sign in" onPress={signIn} />;
}

function Posts() {
  const mozia = useMozia();
  const [posts, setPosts] = useState<MoziaRecord[]>([]);

  useEffect(() => {
    void mozia.records.query(APP_ID, POSTS, { limit: 10 }).then(({ data }) => setPosts(data));
  }, [mozia]);

  return (
    <FlatList
      data={posts}
      keyExtractor={(post) => String(post.id)}
      renderItem={({ item }) => <Text>{String(item.data.title)}</Text>}
    />
  );
}
```

`useMozia()` returns the client itself. Nothing is readable until a collection is opened; see
[Keys and permissions](#keys-and-permissions).

## Sessions

**The SDK does not persist session tokens.** Your app stores the token (secure storage is the
right place) and passes it as `config.sessionToken`. When the token changes on sign-in or
sign-out:
- the provider builds a new client;
- every `useMozia()` consumer receives it;
- live queries resubscribe with the new credentials.

An inline `config={{ … }}` with unchanged values doesn't rebuild the client.

A revoked session (logout, expiry, or an admin's **Sign out everywhere**) makes the next request
reject with 401 `UNAUTHENTICATED`, and live queries on that session end in `status: 'error'`.
Clear the stored token and sign the user in again.

## Keys and permissions

Ship only a **public** key type in an app: `client_key`, `javascript_key` or `dotnet_key`. Never
ship a secret key (`rest_api_key`, `master_key`, `webhook_key`, `file_key`): it can be extracted
from the app binary, and it can write every record in the app.

- A public key can read, and subscribe to, **only collections opened to public keys**. A
  collection that isn't open answers 404, the same as one that doesn't exist.
- **Record writes and file uploads need an app-user session**, and the collection must grant
  `app_user_permissions`. The record ACL applies on top.
- Open a collection with the Mozia CLI, for example
  `mozia collections permissions --app 1 --collection 3 --app-user create,read`, or from your
  server with `PUT /api/apps/{app}/collections/{id}`.

## Live queries (Beta)

Realtime needs a Pusher-protocol WebSocket server (Laravel Reverb) run by the operator. Add its
options to the provider config. **All four are required**; there is no default:

```tsx
<MoziaProvider
  config={{
    serverURL: 'https://mozia.example.com',
    appKey: 'mz_client_…',
    sessionToken,
    reverbKey: 'your-reverb-app-key', // public
    reverbHost: 'reverb.example.com',
    reverbPort: 443,
    reverbSecure: true,
  }}
>
```

Then subscribe from any screen:

```tsx
const { records, status, error } = useLiveQueryState(APP_ID, 'posts', {
  where: { status: 'published' },
  onError: (e) => console.warn(e.message),
});
```

`useLiveQuery` takes the same arguments and returns only `records`. Both stream **changes**, so
load the current rows with `mozia.records.query()` first. The subscription is released when the
component unmounts or the collection, query or client changes.

| `status` | Meaning |
|---|---|
| `'subscribing'` | Registering, or the channel isn't joined yet; no event can arrive |
| `'subscribed'` | Events are delivered |
| `'error'` | The subscription failed; `error` says why |

**Recovery:**
- **Transport outage** (`REALTIME_TRANSPORT_UNAVAILABLE`): moves to `'error'` and returns to
  `'subscribed'` when the socket reconnects. Events during the outage are lost, so reload if that
  matters.
- **Every other error is final:**
  - a collection not opened to this caller (404);
  - a refused channel (401/403);
  - an expired subscription;
  - missing Reverb options (`REALTIME_NOT_CONFIGURED`).

  Remount or change the query to subscribe again.

Delivery is best effort and at most once, with no replay.

## Files

`mozia.files.upload` takes the `{ uri, name, type }` reference a document or image picker returns,
or a `Blob`:

```ts
await mozia.files.upload(APP_ID, { uri: asset.uri, name: asset.fileName, type: asset.mimeType });
const blob = await mozia.files.download(APP_ID, fileId); // read it with FileReader
```

- **`type` is required:** Android refuses a file part without one, so the SDK rejects such an
  upload with `INVALID_ARGUMENT` before sending.
- **Blob uploads:** React Native can't send a `Blob` inside multipart form data, so a `Blob` is
  read into a base64 `data:` URI first. That holds the whole file in memory, so pass the
  picker's reference for large files.
- **Verified:** upload (both forms), download and a missing file's 404, on an Android emulator
  (API 35, release build, Hermes).

## Errors and unsupported features

Every failure is a `MoziaError` (exported here) with `status`, `code`, `message`, `errors` and
`retryAfter`. `status` is `0` when no HTTP answer was involved, with one of these codes:
- `NETWORK_ERROR`, `TIMEOUT` (set `timeoutMs` in the config);
- `INVALID_ARGUMENT`;
- `CLIENT_UNSUPPORTED`, `REALTIME_NOT_CONFIGURED`.

The [JavaScript SDK README](https://github.com/Mozia-Platform/mozia-js#errors) has the full table.

Push, device installations and Cloud Functions need a server key and aren't offered to apps in
Core 1.x. `mozia.push.send`, `mozia.push.register` and `mozia.functions.invoke` are deprecated:
they reject with `CLIENT_UNSUPPORTED` and send nothing. Call those routes from your own server.

## Documentation

- [React Native SDK guide](https://mozia.zossia.com/docs/sdks/react-native)
- [Authentication](https://mozia.zossia.com/docs/guide/authentication)
- [Security and keys](https://mozia.zossia.com/docs/guide/security)
- [Realtime](https://mozia.zossia.com/docs/guide/realtime)

## Development

The test suite needs Node 24 (`.nvmrc`). Node 22.18's `mock.module` leaves the real `pusher-js`
in place, and Node 20 can't run it.

```bash
npm_config_legacy_peer_deps=false npm ci
npm run typecheck && npm test
```

**More checks:**
- `scripts/metro-bundle-check.sh` bundles a fresh React Native 0.77.3 app with Metro and
  compiles it to Hermes bytecode.
- `scripts/android-app-e2e.sh` builds a release app (`fixtures/android-app`: New Architecture,
  Hermes) and runs an in-app test against a disposable Mozia Core on an Android emulator. It
  covers provider, auth, queries, errors, realtime through the hook, file upload and download.
- CI runs the suite from the lockfile, plus the Android app on demand.

Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

Maintained by Mokhlas Hussein ([@iMokhles](https://github.com/iMokhles)) ·
[contact@imokhles.com](mailto:contact@imokhles.com)
