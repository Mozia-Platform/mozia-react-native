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

> **Availability.** **Not published to npm**, so `npm install @mozia/react-native` will not resolve. It also needs `@mozia/js`, whose newest published version is 0.2.0.

Mozia React Native SDK for iOS and Android.

## Installation

**Not published yet.** `@mozia/react-native` is on no registry, and it needs `@mozia/js@0.3.0`,
which is not published either (npm's `0.2.0` predates the Mozia Core 1.0 contract). Until both
are released, install them from source tarballs (`npm pack` in each repository):

```bash
npm install ./mozia-js-0.3.0.tgz ./mozia-react-native-0.2.0.tgz @react-native-community/netinfo
```

Requires Mozia Core 1.0 (`v1.0.0-rc1`), React 18 or later and React Native 0.72 or later.

`@react-native-community/netinfo` is required. `@mozia/js` depends on `pusher-js`, and
Metro resolves that to its React Native build, which imports netinfo. Without it the app
fails to bundle with `Unable to resolve module @react-native-community/netinfo`. It is a
native module, so install it in your app rather than expecting a transitive copy.

## Quick Start

```tsx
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
  as documented there. `push` and `functions` are deprecated in `@mozia/js`: they are
  server-side only and not available from an app.

## License

Apache-2.0. See [LICENSE](LICENSE).
