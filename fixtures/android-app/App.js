// In-app test of @mozia/react-native, run on an Android emulator by scripts/android-app-e2e.sh.
//
// The app asks the host harness (harness.mjs, reached through `adb reverse`) for the address
// and keys of a disposable Mozia Core, then drives the SDK the way an app does: a
// MoziaProvider at the root, useMozia() and useLiveQueryState() in components, the
// React Native runtime's own fetch, FormData, Blob, FileReader, URLSearchParams and
// WebSocket, and Hermes. Every step is reported to the harness (which writes results.json)
// and to logcat (tag ReactNativeJS, prefix MOZIA_E2E). The harness, not this file, decides
// which steps are required.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Text } from 'react-native';
import {
  Mozia,
  MoziaError,
  MoziaProvider,
  useLiveQueryState,
  useMozia,
} from '@mozia/react-native';

const HARNESS = 'http://localhost:18150';
const PASSWORD = 'Password123!';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, predicate, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = predicate();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`timed out after ${ms} ms waiting for ${what}`);
}

function describeError(e) {
  if (!e) return String(e);
  return {
    name: e.name,
    message: e.message,
    status: e.status,
    code: e.code,
  };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Reads a Blob through React Native's FileReader (native BlobModule).
function readText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsText(blob);
  });
}

// global.fetch, wrapped for the duration of `fn` so a test can see the requests the SDK
// makes. React Native installs fetch as a lazy global; it is redefined, then restored.
async function observingFetch(onCall, fn) {
  const original = global.fetch;
  Object.defineProperty(global, 'fetch', {
    configurable: true,
    writable: true,
    value: async (url, init) => {
      const res = await original(url, init);
      onCall(String(url), init ?? {}, res);
      return res;
    },
  });
  try {
    return await fn();
  } finally {
    Object.defineProperty(global, 'fetch', { configurable: true, writable: true, value: original });
  }
}

function Probe({ probe }) {
  const mozia = useMozia();
  useEffect(() => {
    probe.current.client = mozia;
  }, [mozia, probe]);
  return null;
}

function LiveProbe({ probe, appId, collection }) {
  const state = useLiveQueryState(appId, collection, {
    onError: (e) => {
      probe.current.liveErrors.push(describeError(e));
    },
  });
  useEffect(() => {
    probe.current.live = state;
  });
  return <Text>live: {state.status} ({state.records.length} records)</Text>;
}

export default function App() {
  const [config, setConfig] = useState(null);
  const [live, setLive] = useState(null);
  const [lines, setLines] = useState(['starting']);
  const probe = useRef({ client: null, live: null, liveErrors: [] });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const results = [];
    const report = async (step, ok, detail) => {
      const entry = { step, ok, detail };
      results.push(entry);
      console.log(`MOZIA_E2E_STEP ${JSON.stringify(entry)}`);
      setLines((prev) => [...prev, `${ok ? 'PASS' : 'FAIL'} ${step}`]);
      try {
        await fetch(`${HARNESS}/step`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry),
        });
      } catch (e) {
        console.log(`MOZIA_E2E_HARNESS_UNREACHABLE ${e?.message}`);
      }
    };
    // `shown` picks what is reported (the throwaway client key is not logged).
    const step = async (name, fn, shown = (value) => value) => {
      try {
        const detail = await fn();
        await report(name, true, detail === undefined ? null : shown(detail));
        return detail;
      } catch (e) {
        await report(name, false, describeError(e));
        return undefined;
      }
    };

    (async () => {
      await step('app-startup', async () => ({
        os: Platform.OS,
        api: Platform.Version,
        constants: { release: Platform.constants?.Release, model: Platform.constants?.Model },
      }));

      await step('hermes-engine', async () => {
        const hermes = global.HermesInternal;
        check(hermes != null, 'global.HermesInternal is not defined: not running on Hermes');
        const props = hermes.getRuntimeProperties?.() ?? {};
        return {
          HermesInternal: typeof hermes,
          ossReleaseVersion: props['OSS Release Version'] ?? null,
          bytecodeVersion: props['Bytecode Version'] ?? null,
          build: props.Build ?? null,
        };
      });

      const cfg = await step('harness-config', async () => {
        const res = await fetch(`${HARNESS}/config`);
        check(res.ok, `GET /config -> ${res.status}`);
        const body = await res.json();
        check(body.base && body.appId && body.clientKey && body.collectionId, 'incomplete config');
        return body;
      }, (body) => ({ base: body.base, appId: body.appId, collectionId: body.collectionId, reverb: `${body.reverbHost}:${body.reverbPort}` }));
      if (!cfg) {
        await finish();
        return;
      }

      const providerConfig = {
        serverURL: cfg.base,
        appKey: cfg.clientKey,
        reverbKey: cfg.reverbKey,
        reverbHost: cfg.reverbHost,
        reverbPort: cfg.reverbPort,
        reverbSecure: false,
        timeoutMs: 20000,
      };
      setConfig(providerConfig);

      // 1. The SDK is created by the provider and reached through useMozia().
      const anon = await step('provider-init', async () => {
        const client = await waitFor('useMozia() client', () => probe.current.client, 10000);
        check(client instanceof Mozia, 'useMozia() did not return a Mozia client');
        check(client.config.sessionToken === undefined, 'unexpected session on the anonymous client');
        return { client: 'Mozia', serverURL: client.config.serverURL };
      }) && probe.current.client;

      // 2. Sign up, then log in with the same credentials.
      const email = `rn-e2e-${Date.now()}@example.com`;
      let token = null;
      await step('auth-signup', async () => {
        const res = await anon.auth.signup(cfg.appId, {
          name: 'RN Emulator',
          email,
          password: PASSWORD,
          passwordConfirmation: PASSWORD,
          deviceInfo: { deviceName: 'android-emulator', os: `android ${Platform.Version}` },
        });
        check(typeof res?.data?.session_token === 'string', 'no session_token in the signup response');
        return { user: res.data.user?.email === email ? 'created' : res.data.user?.email };
      });
      await step('auth-login', async () => {
        const res = await anon.auth.login(cfg.appId, { email, password: PASSWORD });
        check(typeof res?.data?.session_token === 'string', 'no session_token in the login response');
        token = res.data.session_token;
        return { user: res.data.user?.email === email ? 'logged in' : res.data.user?.email };
      });

      // 3. A new sessionToken through the provider gives every consumer a new client.
      const client = await step('provider-session', async () => {
        check(token, 'no session token');
        setConfig({ ...providerConfig, sessionToken: token });
        const next = await waitFor('a new client with the session', () =>
          probe.current.client !== anon && probe.current.client?.config.sessionToken === token ? probe.current.client : null);
        const me = await next.auth.me(cfg.appId);
        check(me?.data?.user?.email === email, `auth.me returned ${me?.data?.user?.email}`);
        return { me: 'same user', rebuilt: true };
      }) && probe.current.client;
      if (!client) {
        await finish();
        return;
      }

      // 4. records.query WITH parameters: React Native's URLSearchParams implements append()
      //    but throws on set(); @mozia/js 0.3.0 before eddfe00 threw here.
      await step('records-query-params', async () => {
        const tag = `q${Date.now()}`;
        for (const label of ['alpha', 'beta', 'gamma', 'beta']) {
          await client.records.create(cfg.appId, cfg.collectionId, { label, tag });
        }
        const urls = [];
        const page = await observingFetch(
          (url) => { if (url.includes('/records?')) urls.push(url); },
          () => client.records.query(cfg.appId, cfg.collectionId, {
            where: { label: 'beta', tag },
            order: '-createdAt',
            limit: 5,
            skip: 0,
          }),
        );
        check(urls.length === 1, `expected one query request, saw ${urls.length}`);
        const query = urls[0].slice(urls[0].indexOf('?') + 1);
        for (const key of ['where=', 'order=', 'limit=5', 'skip=0']) {
          check(query.includes(key), `the query string lacks ${key}: ${query}`);
        }
        const rows = page?.data ?? [];
        check(rows.length === 2, `expected 2 'beta' records, got ${rows.length}`);
        check(rows.every((r) => r.data.label === 'beta' && r.data.tag === tag), 'the filter was not applied');
        const limited = await client.records.query(cfg.appId, cfg.collectionId, { where: { tag }, limit: 3 });
        check((limited?.data ?? []).length === 3, `limit 3 returned ${(limited?.data ?? []).length}`);
        return { query, filtered: rows.length, limited: limited.data.length };
      });

      // 5. Errors surface as MoziaError with the server's status and code.
      await step('error-not-found', async () => {
        try {
          await client.records.get(cfg.appId, cfg.collectionId, 999999999);
        } catch (e) {
          check(e instanceof MoziaError, `not a MoziaError: ${e?.name}`);
          check(e.status === 404, `status ${e.status}`);
          return { status: e.status, code: e.code };
        }
        throw new Error('records.get of a missing record resolved');
      });
      await step('error-invalid-key', async () => {
        const bad = new Mozia({ serverURL: cfg.base, appKey: 'mozia_invalid_key_for_e2e' });
        try {
          await bad.records.query(cfg.appId, cfg.collectionId, { limit: 1 });
        } catch (e) {
          check(e instanceof MoziaError, `not a MoziaError: ${e?.name}`);
          check(e.status === 401, `status ${e.status}`);
          return { status: e.status, code: e.code };
        }
        throw new Error('a request with an invalid app key resolved');
      });
      await step('error-network', async () => {
        const down = new Mozia({ serverURL: 'http://localhost:9', appKey: cfg.clientKey, timeoutMs: 10000 });
        try {
          await down.auth.me(cfg.appId);
        } catch (e) {
          check(e instanceof MoziaError, `not a MoziaError: ${e?.name}`);
          check(e.code === 'NETWORK_ERROR' && e.status === 0, `code ${e.code} status ${e.status}`);
          return { status: e.status, code: e.code };
        }
        throw new Error('a request to a closed port resolved');
      });

      // 6. Realtime through the hook: join over Reverb, receive a created record, and release
      //    the subscription on unmount. Core must answer the release with 200 (it removed the
      //    subscription), and a replay of the same release with 404 (it is gone).
      await step('realtime-subscribe', async () => {
        setLive({ appId: cfg.appId, collection: cfg.collectionName });
        await waitFor('useLiveQueryState status subscribed or error', () =>
          ['subscribed', 'error'].includes(probe.current.live?.status), 45000);
        check(probe.current.live.status === 'subscribed',
          `status ${probe.current.live.status}: ${JSON.stringify(describeError(probe.current.live.error))}`);
        return { status: 'subscribed' };
      });
      await step('realtime-event', async () => {
        check(probe.current.live?.status === 'subscribed', 'not subscribed');
        const made = await client.records.create(cfg.appId, cfg.collectionId, { label: 'from-the-emulator' });
        const id = made.data.id;
        const seen = await waitFor('the record.created event in the hook', () =>
          probe.current.live.records.find((r) => r.id === id), 20000);
        check(seen.data.label === 'from-the-emulator', `label ${seen.data.label}`);
        return { recordId: id, delivered: true };
      });
      await step('realtime-unsubscribe-on-unmount', async () => {
        check(probe.current.live, 'the live probe never mounted');
        const releases = [];
        await observingFetch(
          (url, init, res) => {
            if (url.endsWith('/realtime/unsubscribe')) releases.push({ url, init, status: res.status });
          },
          async () => {
            setLive(null);
            await waitFor('the unsubscribe request', () => releases.length > 0, 15000);
          },
        );
        check(releases.length === 1, `expected one release, saw ${releases.length}`);
        check(releases[0].status === 200, `Core answered the release with ${releases[0].status}`);
        const replay = await fetch(releases[0].url, releases[0].init);
        check(replay.status === 404, `replaying the release got ${replay.status}, expected 404 (already removed)`);
        check(probe.current.liveErrors.length === 0, `hook errors: ${JSON.stringify(probe.current.liveErrors)}`);
        return { release: releases[0].status, replay: replay.status };
      });

      // 7. Files. The SDK's documented form is a Blob; React Native apps usually hold a
      //    { uri, name, type } reference instead. Both are tried and reported separately.
      const uploaded = {};
      await step('file-upload-blob', async () => {
        const blob = new Blob(['hello from a React Native Blob'], { type: 'text/plain' });
        const res = await client.files.upload(cfg.appId, blob, 'blob.txt');
        check(res?.data?.id, `no file id: ${JSON.stringify(res)?.slice(0, 200)}`);
        uploaded.blob = { id: res.data.id, text: 'hello from a React Native Blob' };
        return { id: res.data.id, size: res.data.size ?? null, name: res.data.original_name ?? res.data.name ?? null };
      });
      await step('file-upload-uri', async () => {
        // "hello from a React Native file uri", base64
        const file = {
          uri: 'data:text/plain;base64,aGVsbG8gZnJvbSBhIFJlYWN0IE5hdGl2ZSBmaWxlIHVyaQ==',
          name: 'uri.txt',
          type: 'text/plain',
        };
        const res = await client.files.upload(cfg.appId, file, 'uri.txt');
        check(res?.data?.id, `no file id: ${JSON.stringify(res)?.slice(0, 200)}`);
        uploaded.uri = { id: res.data.id, text: 'hello from a React Native file uri' };
        return { id: res.data.id, size: res.data.size ?? null, name: res.data.original_name ?? res.data.name ?? null };
      });
      await step('file-download', async () => {
        const got = {};
        for (const [kind, f] of Object.entries(uploaded)) {
          const blob = await client.files.download(cfg.appId, f.id);
          const text = await readText(blob);
          check(text === f.text, `${kind}: downloaded ${JSON.stringify(text)}, uploaded ${JSON.stringify(f.text)}`);
          got[kind] = { id: f.id, bytes: blob.size };
        }
        check(Object.keys(got).length > 0, 'nothing was uploaded, so nothing could be downloaded');
        return got;
      });
      await step('file-not-found', async () => {
        try {
          await client.files.download(cfg.appId, 999999999);
        } catch (e) {
          check(e instanceof MoziaError && e.status === 404, `${e?.name} ${e?.status}`);
          return { status: e.status, code: e.code };
        }
        throw new Error('downloading a missing file resolved');
      });

      // 8. Logout invalidates the session on the server.
      await step('auth-logout', async () => {
        await client.auth.logout(cfg.appId);
        try {
          await client.auth.me(cfg.appId);
        } catch (e) {
          check(e instanceof MoziaError && e.status === 401, `${e?.name} ${e?.status}`);
          return { after: e.status };
        }
        throw new Error('auth.me still succeeded after logout');
      });

      await finish();
    })().catch(async (e) => {
      await report('runner', false, describeError(e));
      await finish();
    });

    async function finish() {
      const summary = { done: true, steps: results.length, failed: results.filter((r) => !r.ok).map((r) => r.step) };
      console.log(`MOZIA_E2E_DONE ${JSON.stringify(summary)}`);
      setLines((prev) => [...prev, `DONE ${summary.failed.length === 0 ? 'all passed' : `failed: ${summary.failed.join(', ')}`}`]);
      try {
        await fetch(`${HARNESS}/done`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ summary, results }),
        });
      } catch (e) {
        console.log(`MOZIA_E2E_HARNESS_UNREACHABLE ${e?.message}`);
      }
    }
  }, []);

  return (
    <ScrollView>
      <Text>Mozia React Native e2e</Text>
      {lines.map((line, i) => <Text key={i}>{line}</Text>)}
      {config ? (
        <MoziaProvider config={config}>
          <Probe probe={probe} />
          {live ? <LiveProbe probe={probe} appId={live.appId} collection={live.collection} /> : null}
        </MoziaProvider>
      ) : null}
    </ScrollView>
  );
}
