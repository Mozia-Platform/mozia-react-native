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
| **Version** | `0.3.0`, with `@mozia/js` 0.4.0 |
| **Mozia Core** | 1.0.0 or later (Core 1.1.0 adds no client-facing changes) |
| **React Native** | 0.72 or later, React 18 or later (tested with React Native 0.77.3, React 18.3.1) |
| **Platforms** | Android verified on an emulator; **not yet run on iOS** |
| **Realtime** | Beta: needs a Laravel Reverb server next to Core |

## Quick start

**1. Install** the SDK, the JavaScript SDK it builds on, and netinfo:

```bash
npm install @mozia/react-native@^0.3.0 @mozia/js@^0.4.0 @react-native-community/netinfo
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

Cloud Functions and privileged push **sending** need a server key and aren't offered to apps.
`mozia.push.send`, `mozia.push.register` and `mozia.functions.invoke` are deprecated: they reject
with `CLIENT_UNSUPPORTED` and send nothing. Call those routes from your own server (`MoziaServer`
in `@mozia/js`, server-side only — it is intentionally not re-exported here).

Managing **this device's own** push installation does not need a server key: on Mozia Core 1.3.0 an
authenticated app user can register, rotate, update and remove its own installation with just the
public app key and a session. See [Push notifications](#push-notifications).

## Push notifications

> Requires **Mozia Core 1.3.0** and the matching `@mozia/js` candidate (see
> [JavaScript dependency](#javascript-dependency)). Unreleased.

Mozia keeps a **device installation** — the app user, this device, and its current FCM/APNs token —
so your server can target notifications. This SDK manages only *this device's own* installation,
with the public app key plus a session. It never needs a server key, and privileged **sending**
stays server-side (`mozia.push.send` rejects with `CLIENT_UNSUPPORTED`).

**The app owns its native push setup.** The SDK does **not** request notification permissions,
initialize Firebase, register for remote notifications, present notifications, add Firebase/Expo
dependencies or change entitlements. You obtain the device token from your provider and hand it in;
Mozia keeps the installation in sync with the session.

### The `usePushToken` hook

```tsx
import { usePushToken } from '@mozia/react-native';
import { Platform } from 'react-native';

function PushSync({ deviceToken }: { deviceToken: string | null }) {
  // `deviceToken` is whatever your FCM/APNs layer gave you (null until you have one).
  const { registered, error, remove } = usePushToken(deviceToken, {
    appId: APP_ID,
    deviceType: Platform.OS === 'ios' ? 'ios' : 'android',
    pushType: Platform.OS === 'ios' ? 'apns' : 'fcm',
  });
  // The hook reads the current session from <MoziaProvider>. On login it registers, on a token
  // refresh it rotates in place, and on logout/account-switch (a new provider session) it
  // re-registers for the new user. Call `remove()` as part of your own sign-out.
  return null;
}
```

A token obtained **before** login is held and registered as soon as a session exists. Concurrent
token-refresh callbacks are serialized and coalesced, and a result whose session changed while it
was in flight is discarded — so a late callback can never bind a token to the wrong account.

### Android (FCM) — the app's native part is Firebase's, not Mozia's

```ts
import messaging from '@react-native-firebase/messaging';

// YOUR app: request permission and get the token however you already do.
await messaging().requestPermission();            // app decision, not the SDK's
const token = await messaging().getToken();         // FCM token
setDeviceToken(token);                              // feed it to usePushToken(...)

// Keep it fresh — FCM rotates tokens:
const unsubscribe = messaging().onTokenRefresh(setDeviceToken);
```

### iOS (APNs)

```ts
// YOUR app registers for remote notifications and receives the APNs token (via @react-native-firebase
// /messaging, Notifee, or a native module). Then:
setDeviceToken(apnsToken);                          // pushType: 'apns'
```

### Without React — the manager

Use `MoziaPushTokenManager` directly from a background token-refresh handler or an app-start
bootstrap:

```ts
import { createPushTokenManager } from '@mozia/react-native';

const pushTokens = createPushTokenManager({ appId: APP_ID, deviceType: 'android', pushType: 'fcm' });
pushTokens.setClient(mozia.withSession(sessionToken)); // on login / account switch (null on logout)
pushTokens.setToken(fcmToken);                         // on first token and every refresh
await pushTokens.whenIdle();                           // optional: await the first registration
// Metadata (app version, locale) can be updated directly:
await mozia.withSession(sessionToken).installations.updateMetadata(APP_ID, { appVersion: '2.1.0' });
```

### Logout and account switching

- **Logout:** `await mozia.auth.logout(APP_ID, true)` ends the session and removes this device's
  installation in one request (or call `remove()` on the hook/manager, then `logout(APP_ID)`).
- **Account switching on a shared device:** log the first user **out** first. A push token proves
  possession of a device, not ownership of another user's installation: registering a token that
  still belongs to a logged-in user is refused by Core with `INSTALLATION_OWNERSHIP_CONFLICT` (409)
  and surfaces through `onError` — the device is never silently stolen.

Delivery is never guaranteed: a `provider_accepted` status means the provider took the message, not
that the device received it.

## JavaScript dependency

The push APIs above come from an **unreleased** `@mozia/js` candidate. `package.json` still declares
the published range, so the release manifest stays correct. For development and CI, pin the exact
candidate without touching `package.json`:

```bash
node scripts/use-js-candidate.mjs          # builds + packs the pinned @mozia/js commit, installs --no-save
# or point at a local checkout:
MOZIA_JS_CANDIDATE=../mozia-js node scripts/use-js-candidate.mjs
```

The script pins the **exact full `@mozia/js` commit SHA** and, after installing, verifies the
candidate really provides the installation APIs (`SelfInstallationParams`, `PushInstallation`,
`DeviceType`, `PushProvider`) and the `./server` entry — so a candidate-dependent test can never
silently pass against the published package. In CI, `rn-checks` runs this step only when the
pipeline is triggered with `use_js_candidate=true` (qualification); the default keeps mainline CI on
the published `@mozia/js`. The pinned SHA must be reachable on the `@mozia/js` remote (pushed) for
the CI run to build it.

**Release order is JavaScript first, then React Native.** Publish `@mozia/js` with the installation
APIs, then bump this package's `dependencies["@mozia/js"]` to that published version and remove the
dev pin. Package versions are not finalized here.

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

The push-token manager tests (`test/push-token.test.tsx`) run against any installed `@mozia/js`.
The installation-surface tests (`test/push-installations.test.tsx`) and `typecheck` against the new
push APIs need the candidate pinned first: `node scripts/use-js-candidate.mjs` (see
[JavaScript dependency](#javascript-dependency)); without it they self-skip.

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
