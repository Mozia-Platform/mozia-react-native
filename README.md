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

## API

- MoziaProvider, useMozia, useLiveQuery
- Same API as @mozia/js for auth, records, files, push, functions

## License

Apache-2.0. See [LICENSE](LICENSE).
