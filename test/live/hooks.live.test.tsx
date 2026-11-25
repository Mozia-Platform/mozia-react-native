// LIVE, opt-in: the provider and hooks against a running Mozia Core 1.0.0 and its Reverb
// server, rendered with react-test-renderer in Node. Nothing is mocked: real fetch, the real
// @mozia/js, the real pusher-js (its Node build), a real WebSocket. This exercises the hook
// code paths that do not depend on the React Native runtime; it is NOT a device test.
//
// Skipped unless MOZIA_LIVE_URL, MOZIA_LIVE_REVERB_PORT and MOZIA_LIVE_REVERB_KEY are set.
// Run against a DISPOSABLE server only (it registers a developer and creates an app):
//   node --import tsx --test test/live/hooks.live.test.tsx
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

const BASE = process.env.MOZIA_LIVE_URL;
const PORT = process.env.MOZIA_LIVE_REVERB_PORT;
const KEY = process.env.MOZIA_LIVE_REVERB_KEY;

async function provision(base: string) {
  const cookies: Record<string, string> = {};
  const jar = () => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const absorb = (res: Response) => {
    for (const c of (res.headers as any).getSetCookie?.() ?? []) {
      const [kv] = c.split(';'); const i = kv.indexOf('=');
      cookies[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  const web = async (path: string, body: unknown) => {
    const res = await fetch(base + path, {
      method: 'POST', redirect: 'manual', body: JSON.stringify(body),
      headers: {
        Accept: 'application/json', 'Content-Type': 'application/json',
        'X-XSRF-TOKEN': decodeURIComponent(cookies['XSRF-TOKEN'] ?? ''), Referer: base + '/', Cookie: jar(),
      },
    });
    absorb(res);
    return res;
  };
  absorb(await fetch(base + '/login', { headers: { Accept: 'text/html' } }));
  const tag = `${Date.now()}${Math.random().toString(16).slice(2, 6)}`;
  const reg = await web('/register', { name: 'RN Live', email: `rn${tag}@example.com`, password: 'Password123!', password_confirmation: 'Password123!' });
  if (![200, 201, 204, 302].includes(reg.status)) throw new Error(`register -> ${reg.status}`);
  const app = await (await web('/api/apps', { name: `RN Live ${tag}` })).json();
  const appId = app?.data?.id ?? app?.id;
  const key = await (await web(`/api/apps/${appId}/keys`, { key_type: 'client_key' })).json();
  const clientKey = key?.data?.raw_key ?? key?.raw_key;
  const col = await (await web(`/api/apps/${appId}/collections`, {
    name: 'rnnotes', app_user_permissions: { create: true, read: true, update: true, delete: true },
  })).json();
  return { appId: Number(appId), clientKey: String(clientKey), collectionId: Number(col?.data?.id ?? col?.id) };
}

const waitFor = async (predicate: () => boolean, ms = 15000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return predicate();
};

if (!BASE || !PORT || !KEY) {
  test('live hooks', { skip: 'MOZIA_LIVE_URL, MOZIA_LIVE_REVERB_PORT and MOZIA_LIVE_REVERB_KEY are not set' }, () => {});
} else {
  let TestRenderer: typeof import('react-test-renderer');
  let sdk: typeof import('../../src/index');
  let env: Awaited<ReturnType<typeof provision>>;
  let sessionToken: string;

  before(async () => {
    TestRenderer = (await import('react-test-renderer')).default as unknown as typeof import('react-test-renderer');
    sdk = await import('../../src/index');
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    env = await provision(BASE);
    const anon = new sdk.Mozia({ serverURL: BASE, appKey: env.clientKey });
    const res = await anon.auth.signup(env.appId, {
      name: 'RN User', email: `rnu${Date.now()}@example.com`, password: 'Password123!', passwordConfirmation: 'Password123!',
    });
    sessionToken = res.data.session_token;
  });

  test('useLiveQueryState joins over Reverb, receives a created record, and releases on unmount', { timeout: 60000 }, async () => {
    const config = {
      serverURL: BASE, appKey: env.clientKey, sessionToken,
      reverbKey: KEY, reverbHost: new URL(BASE).hostname, reverbPort: Number(PORT), reverbSecure: false,
    };
    const out: { state?: any; client?: any } = {};
    const Screen = () => {
      out.client = sdk.useMozia();
      out.state = sdk.useLiveQueryState(env.appId, 'rnnotes', { onError: () => {} });
      return null;
    };
    let r!: ReturnType<typeof TestRenderer.create>;
    await TestRenderer.act(async () => {
      r = TestRenderer.create(<sdk.MoziaProvider config={config}><Screen /></sdk.MoziaProvider>);
    });
    const settle = () => TestRenderer.act(async () => { await new Promise((res) => setTimeout(res, 100)); });

    for (let i = 0; i < 150 && out.state.status !== 'subscribed' && out.state.status !== 'error'; i++) await settle();
    assert.equal(out.state.status, 'subscribed', `status ${out.state.status} ${out.state.error?.code ?? ''}`);

    const made = await out.client.records.create(env.appId, env.collectionId, { label: 'from-rn-live' });
    for (let i = 0; i < 150 && !out.state.records.some((x: any) => x.id === made.data.id); i++) await settle();
    assert.ok(out.state.records.some((x: any) => x.id === made.data.id && x.data.label === 'from-rn-live'), 'record event not delivered to the hook');

    // Unmount releases the subscription over REST; watch the real request go out and succeed.
    const realFetch = globalThis.fetch;
    const released: number[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const res = await realFetch(url, init);
      if (String(url).endsWith('/realtime/unsubscribe')) released.push(res.status);
      return res;
    }) as typeof fetch;
    try {
      await TestRenderer.act(async () => { r.unmount(); });
      assert.ok(await waitFor(() => released.length > 0, 10000), 'no unsubscribe request on unmount');
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.deepEqual(released, [200], 'the server released exactly one subscription');
    assert.equal(out.state.error, null);
  });

  test('a provider without Reverb options reports REALTIME_NOT_CONFIGURED against a live server', async () => {
    const out: { state?: any } = {};
    const Screen = () => { out.state = sdk.useLiveQueryState(env.appId, 'rnnotes', { onError: () => {} }); return null; };
    let r!: ReturnType<typeof TestRenderer.create>;
    await TestRenderer.act(async () => {
      r = TestRenderer.create(<sdk.MoziaProvider config={{ serverURL: BASE, appKey: env.clientKey, sessionToken }}><Screen /></sdk.MoziaProvider>);
    });
    await TestRenderer.act(async () => { await new Promise((res) => setTimeout(res, 50)); });
    assert.equal(out.state.status, 'error');
    assert.equal(out.state.error.code, 'REALTIME_NOT_CONFIGURED');
    await TestRenderer.act(async () => { r.unmount(); });
  });

  test('auth and records through useMozia work against the live server; push is refused locally', async () => {
    let client!: InstanceType<typeof sdk.Mozia>;
    const Probe = () => { client = sdk.useMozia(); return null; };
    let r!: ReturnType<typeof TestRenderer.create>;
    await TestRenderer.act(async () => {
      r = TestRenderer.create(<sdk.MoziaProvider config={{ serverURL: BASE, appKey: env.clientKey, sessionToken }}><Probe /></sdk.MoziaProvider>);
    });
    const me = await client.auth.me(env.appId);
    assert.equal(me.data.user.name, 'RN User');
    const made = await client.records.create(env.appId, env.collectionId, { label: 'مرحبا' });
    const got = await client.records.get(env.appId, env.collectionId, made.data.id);
    assert.equal(got.data.data.label, 'مرحبا');
    assert.equal(got.data.is_owner, true);
    await assert.rejects(() => client.records.get(env.appId, env.collectionId, 999999999), (e: any) => e instanceof sdk.MoziaError && e.status === 404);
    await assert.rejects(() => client.push.send(env.appId, { title: 't', body: 'b' }), (e: any) => e.code === 'CLIENT_UNSUPPORTED');
    await client.auth.logout(env.appId);
    await assert.rejects(() => client.auth.me(env.appId), (e: any) => e.status === 401);
    await TestRenderer.act(async () => { r.unmount(); });
  });
}
