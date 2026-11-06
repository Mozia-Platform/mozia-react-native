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
