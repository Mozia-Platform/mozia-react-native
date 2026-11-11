/**
 * Compile-time assertions for the provider configuration. `npm run typecheck` fails if any
 * of them stops holding.
 */
import type { ComponentProps } from 'react';
import type { MoziaProvider } from '../src/index';

type Config = ComponentProps<typeof MoziaProvider>['config'];

// --- the realtime options useLiveQuery connects with are accepted -----------------------
const realtime: Config = {
  serverURL: 'https://mozia.test',
  appKey: 'mz_js_key',
  sessionToken: 'tok',
  reverbKey: 'rk',
  reverbHost: 'ws.mozia.test',
  reverbPort: 443,
  reverbSecure: true,
};
void realtime;

// @ts-expect-error appKey is required
const missingKey: Config = { serverURL: 'https://mozia.test' };
void missingKey;
