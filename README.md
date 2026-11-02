# @mozia/react-native

Mozia React Native SDK for iOS and Android.

## Installation

```bash
npm install @mozia/react-native @mozia/js
```

## Quick Start

```tsx
import { MoziaProvider, useMozia } from '@mozia/react-native';

function App() {
  return (
    <MoziaProvider config={{ serverURL: 'https://your-mozia-server.com', appKey: 'key' }}>
      <MyScreen />
    </MoziaProvider>
  );
}

function MyScreen() {
  const { mozia } = useMozia();
  const { data } = await mozia.records.query(1, 1, { limit: 10 });
  return null;
}
```

## Key safety

`appKey` in a client application must be a **public** key type — `javascript_key`,
`client_key` or `dotnet_key`. Never ship a secret key (`rest_api_key`, `master_key`,
`webhook_key`, `file_key`): a key compiled into an app or served in a bundle can be read
from it, and secret keys carry write access to every record in the app.

A public key authorizes analytics and payment intents, and reads plus realtime subscriptions
**only on collections that have been opened to public keys**. It can also list the collections it
is allowed to see. Nothing is open by default: a collection that has not been
granted `public_key_permissions.read` answers 404, the same answer it gives for a collection that
does not exist.

**Record writes and file uploads require an app-user session token** — sign the user in, then use
the session client — and those collections need `app_user_permissions` too. The server applies the
record ACL on top of both.

Grant access with `mozia collections permissions --app <id> --collection <id> --public-read`
(or `--app-user create,read`), or a `PUT /api/apps/{app}/collections/{id}` using a server-side key.

## API

- MoziaProvider, useMozia, useLiveQuery
- Same API as @mozia/js for auth, records, files, push, functions

## License

MIT
