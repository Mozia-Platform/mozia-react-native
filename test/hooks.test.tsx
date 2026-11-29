// Provider and hook behaviour, rendered with react-test-renderer against the REAL
// @mozia/js package. Only the edges are replaced: `fetch` answers like Core 1.0.0's realtime
// endpoints, and `pusher-js` is an in-process fake. No server, no socket, no device.
//
// Run with `npm test` after installing @mozia/js (see the CI workflow).
import test, { before, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import React, { StrictMode } from 'react';

class FakeChannel {
  handlers: Record<string, Array<(data: unknown) => void>> = {};
  bind(event: string, fn: (data: unknown) => void) { (this.handlers[event] ??= []).push(fn); }
  unbind_all() { this.handlers = {}; }
  emit(event: string, data: unknown) { for (const fn of this.handlers[event] ?? []) fn(data); }
}

class FakePusher {
  static all: FakePusher[] = [];
  channels: Record<string, FakeChannel> = {};
  connection = new FakeChannel();
  disconnected = false;
  constructor(public key: string, public options: Record<string, any>) { FakePusher.all.push(this); }
  subscribe(name: string) { return (this.channels[name] ??= new FakeChannel()); }
  unsubscribe(name: string) { delete this.channels[name]; }
  disconnect() { this.disconnected = true; }
}

mock.module('pusher-js', { defaultExport: FakePusher });

// Loaded after the pusher-js mock is registered. The package is CommonJS to tsx, so this
// cannot be a top-level await.
let TestRenderer: typeof import('react-test-renderer');
let act: typeof import('react-test-renderer').act;
let sdk: typeof import('../src/index');
let MoziaProvider: typeof import('../src/index').MoziaProvider;
let useMozia: typeof import('../src/index').useMozia;
let useLiveQuery: typeof import('../src/index').useLiveQuery;
let useLiveQueryState: typeof import('../src/index').useLiveQueryState;

before(async () => {
  TestRenderer = (await import('react-test-renderer')).default as unknown as typeof import('react-test-renderer');
  act = TestRenderer.act;
  sdk = await import('../src/index');
  ({ MoziaProvider, useMozia, useLiveQuery, useLiveQueryState } = sdk);
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

type Call = { path: string; headers: Record<string, string>; body?: any };
let calls: Call[];
let subscribeReply: { status: number; body: unknown };
let unsubscribeStatus: number;
let pendingSubscribe: Array<() => void>;
let holdSubscribe: boolean;
let channelSeq: number;

beforeEach((t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  calls = [];
  FakePusher.all = [];
  channelSeq = 0;
  subscribeReply = { status: 201, body: null };
  unsubscribeStatus = 200;
  pendingSubscribe = [];
  holdSubscribe = false;
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const reply = (status: number, body: unknown) =>
      ({ ok: status < 300, status, headers: { get: () => null }, json: async () => body }) as unknown as Response;
    if (path.endsWith('/realtime/subscribe')) {
      if (holdSubscribe) await new Promise<void>((r) => pendingSubscribe.push(r));
      if (subscribeReply.status !== 201) return reply(subscribeReply.status, subscribeReply.body);
      channelSeq += 1;
      return reply(201, { success: true, data: { subscription_id: `sub_${channelSeq}`, channel: `private-mozia.rt.${channelSeq}`, collection: 'notes' } });
    }
    if (path.endsWith('/realtime/unsubscribe')) {
      return unsubscribeStatus === 200
        ? reply(200, { success: true, data: { message: 'Unsubscribed successfully.' } })
        : reply(unsubscribeStatus, { success: false, message: 'Unauthenticated.', code: 'UNAUTHENTICATED' });
    }
    return reply(200, { success: true, data: [], meta: { limit: 20, skip: 0 } });
  }) as typeof fetch;
});

const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); });
// @mozia/js 0.3.0 takes the Reverb options explicitly (no invented key or port), so the
// shared config carries a complete set; tests that need otherwise override it.
const config = {
  serverURL: 'https://mozia.test', appKey: 'mz_js_key',
  reverbKey: 'rk-test', reverbHost: 'ws.mozia.test', reverbPort: 8080, reverbSecure: false,
};
const channel = () => FakePusher.all.at(-1)!.channels[`private-mozia.rt.${channelSeq}`];
const rec = (id: number, label: string) => ({ id, data: { label }, created_at: 't', updated_at: 't' });
const event = (type: string, id: number, label?: string) =>
  ({ subscription_id: `sub_${channelSeq}`, type, collection_id: 2, record: label === undefined ? { id } : rec(id, label), timestamp: 't' });

function render(ui: React.ReactElement) {
  let r!: ReturnType<typeof TestRenderer.create>;
  act(() => { r = TestRenderer.create(ui); });
  return r;
}

// --- exports and wiring -------------------------------------------------------------

test('every public runtime export resolves', () => {
  for (const name of ['Mozia', 'MoziaError', 'isReadable', 'MoziaProvider', 'useMozia', 'useLiveQuery', 'useLiveQueryState']) {
    assert.equal(typeof (sdk as Record<string, unknown>)[name], 'function', name);
  }
  assert.equal(typeof new sdk.Mozia(config).livequery.subscribe, 'function', 'the JS client used by useLiveQuery has livequery');
});

test('useMozia outside a provider throws a clear error', () => {
  const Probe = () => { useMozia(); return null; };
  const original = console.error;
  console.error = () => {};
  try {
    assert.throws(() => render(<Probe />), /useMozia must be used within a MoziaProvider/);
  } finally {
    console.error = original;
  }
});

test('an inline config does not rebuild the client on every render', () => {
  const seen = new Set<unknown>();
  const Probe = () => { seen.add(useMozia()); return null; };
  const r = render(<MoziaProvider config={{ ...config }}><Probe /></MoziaProvider>);
  act(() => r.update(<MoziaProvider config={{ ...config }}><Probe /></MoziaProvider>));
  assert.equal(seen.size, 1);
  act(() => r.unmount());
});

test('a new session token propagates: the client changes and sends it', async () => {
  const clients: Array<InstanceType<typeof sdk.Mozia>> = [];
  const Probe = () => { clients.push(useMozia()); return null; };
  const r = render(<MoziaProvider config={config}><Probe /></MoziaProvider>);
  await clients.at(-1)!.records.query(1, 3);
  assert.equal('X-Mozia-Session-Token' in calls.at(-1)!.headers, false);

  act(() => r.update(<MoziaProvider config={{ ...config, sessionToken: 'tok_1' }}><Probe /></MoziaProvider>));
  assert.notEqual(clients.at(-1), clients[0]);
  await clients.at(-1)!.records.query(1, 3);
  assert.equal(calls.at(-1)!.headers['X-Mozia-Session-Token'], 'tok_1');
  act(() => r.unmount());
});

test('realtime options given to the provider reach the WebSocket connection', async () => {
  const Live = () => { useLiveQuery(1, 'notes'); return null; };
  const r = render(
    <MoziaProvider config={{ ...config, reverbKey: 'rk', reverbHost: 'ws.mozia.test', reverbPort: 8443, reverbSecure: true }}>
      <Live />
    </MoziaProvider>,
  );
  await flush();
  const p = FakePusher.all.at(-1)!;
  assert.equal(p.key, 'rk');
  assert.equal(p.options.wsHost, 'ws.mozia.test');
  assert.equal(p.options.wsPort, 8443);
  act(() => r.unmount());
  await flush();
});

// --- useLiveQueryState ----------------------------------------------------------------

function Harness(props: { collection?: string; where?: Record<string, unknown>; onEnter?: (r: any) => void; onError?: (e: Error) => void; out: { state?: any } }) {
  const state = useLiveQueryState(1, props.collection ?? 'notes', { where: props.where, onEnter: props.onEnter, onError: props.onError });
  props.out.state = state;
  return null;
}

test('status stays subscribing after REST registration, and is subscribed once the channel is joined', async () => {
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} /></MoziaProvider>);
  assert.equal(out.state.status, 'subscribing');
  await flush();
  assert.ok(channel(), 'registered over REST and the socket is joining');
  assert.equal(out.state.status, 'subscribing', 'registration alone is not readiness');
  act(() => channel().emit('pusher:subscription_succeeded', {}));
  assert.equal(out.state.status, 'subscribed');

  act(() => channel().emit('record.created', event('record.created', 4, 'a')));
  act(() => channel().emit('record.created', event('record.created', 5, 'b')));
  act(() => channel().emit('record.updated', event('record.updated', 4, 'a2')));
  act(() => channel().emit('record.removed', event('record.removed', 5)));
  assert.deepEqual(out.state.records.map((x: any) => [x.id, x.data.label]), [[4, 'a2']]);
  assert.equal(out.state.error, null);
  act(() => r.unmount());
  await flush();
});

// Core 1.1.2 (SDK-0 contract T13): realtime sends the read-filtered stored shape, so a record
// with every field hidden, or keyed 0..n-1, arrives with list data. @mozia/js 0.4 converts it
// before the hook stores it, and an update replaces the record by id as before.
test('list-shaped realtime data reaches the hook state as an object', async () => {
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} /></MoziaProvider>);
  await flush();
  act(() => channel().emit('pusher:subscription_succeeded', {}));
  const raw = (type: string, id: number, data: unknown) =>
    ({ subscription_id: `sub_${channelSeq}`, type, collection_id: 2, record: { id, data, created_at: 't', updated_at: 't' }, timestamp: 't' });
  act(() => channel().emit('record.created', raw('record.created', 4, [])));
  act(() => channel().emit('record.created', raw('record.created', 5, ['a', 'b'])));
  assert.deepEqual(out.state.records.map((x: any) => [x.id, x.data]), [[4, {}], [5, { 0: 'a', 1: 'b' }]]);
  act(() => channel().emit('record.updated', raw('record.updated', 4, { label: 'now visible', tags: [] })));
  assert.deepEqual(out.state.records.map((x: any) => [x.id, x.data]), [[4, { label: 'now visible', tags: [] }], [5, { 0: 'a', 1: 'b' }]]);
  act(() => r.unmount());
  await flush();
});

test('the latest onEnter is called without resubscribing', async () => {
  const out: { state?: any } = {};
  const seen: string[] = [];
  const r = render(<MoziaProvider config={config}><Harness out={out} onEnter={() => seen.push('old')} /></MoziaProvider>);
  await flush();
  act(() => r.update(<MoziaProvider config={config}><Harness out={out} onEnter={() => seen.push('new')} /></MoziaProvider>));
  await flush();
  act(() => channel().emit('record.created', event('record.created', 1, 'x')));
  assert.deepEqual(seen, ['new']);
  assert.equal(calls.filter((c) => c.path.endsWith('/subscribe')).length, 1, 'a new callback must not resubscribe');
  act(() => r.unmount());
  await flush();
});

test('an equal where object on re-render does not resubscribe; a changed one does, and clears records', async () => {
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} where={{ done: false }} /></MoziaProvider>);
  await flush();
  act(() => channel().emit('record.created', event('record.created', 1, 'x')));
  act(() => r.update(<MoziaProvider config={config}><Harness out={out} where={{ done: false }} /></MoziaProvider>));
  await flush();
  assert.equal(calls.filter((c) => c.path.endsWith('/subscribe')).length, 1);

  act(() => r.update(<MoziaProvider config={config}><Harness out={out} where={{ done: true }} /></MoziaProvider>));
  await flush();
  const subs = calls.filter((c) => c.path.endsWith('/subscribe'));
  assert.equal(subs.length, 2);
  assert.deepEqual(subs[1].body.where, { done: true });
  assert.deepEqual(out.state.records, []);
  assert.equal(calls.filter((c) => c.path.endsWith('/unsubscribe')).length, 1, 'the old subscription is released');
  act(() => r.unmount());
  await flush();
});

test('unmount releases the subscription and later events change nothing', async () => {
  const out: { state?: any } = {};
  const seen: number[] = [];
  const r = render(<MoziaProvider config={config}><Harness out={out} onEnter={(x) => seen.push(x.id)} /></MoziaProvider>);
  await flush();
  const ch = channel();
  const pusher = FakePusher.all.at(-1)!;
  act(() => r.unmount());
  await flush();
  assert.equal(pusher.disconnected, true);
  assert.equal(calls.filter((c) => c.path.endsWith('/unsubscribe')).length, 1);
  ch.emit('record.created', event('record.created', 9, 'late'));
  assert.deepEqual(seen, []);
});

test('unmounting while subscribe is in flight releases the subscription when it arrives', async () => {
  holdSubscribe = true;
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} /></MoziaProvider>);
  await flush();
  act(() => r.unmount());
  pendingSubscribe.forEach((go) => go());
  await flush();
  assert.equal(calls.filter((c) => c.path.endsWith('/unsubscribe')).length, 1);
  assert.equal(FakePusher.all.at(-1)!.disconnected, true);
});

test('StrictMode double mounting leaves exactly one live subscription', async () => {
  const out: { state?: any } = {};
  const r = render(<StrictMode><MoziaProvider config={config}><Harness out={out} /></MoziaProvider></StrictMode>);
  await flush();
  const subs = calls.filter((c) => c.path.endsWith('/subscribe')).length;
  const unsubs = calls.filter((c) => c.path.endsWith('/unsubscribe')).length;
  assert.equal(subs - unsubs, 1);
  assert.equal(FakePusher.all.filter((p) => !p.disconnected).length, 1);
  act(() => r.unmount());
  await flush();
});

test('a refused subscription is reported through onError and status, not as an empty list', async () => {
  subscribeReply = { status: 404, body: { success: false, message: "Collection 'notes' not found.", code: 'NOT_FOUND' } };
  const out: { state?: any } = {};
  const errors: any[] = [];
  const r = render(<MoziaProvider config={config}><Harness out={out} onError={(e) => errors.push(e)} /></MoziaProvider>);
  await flush();
  assert.equal(out.state.status, 'error');
  assert.equal(out.state.error.status, 404);
  assert.equal(errors.length, 1);
  assert.equal(FakePusher.all.length, 0, 'no socket for a refused subscription');
  act(() => r.unmount());
});

test('without onError a refusal is logged with the permission hint', async () => {
  subscribeReply = { status: 404, body: { success: false, message: 'not found', code: 'NOT_FOUND' } };
  const logged: string[] = [];
  const original = console.error;
  console.error = (msg: string) => { logged.push(msg); };
  try {
    const r = render(<MoziaProvider config={config}><Harness out={{}} /></MoziaProvider>);
    await flush();
    act(() => r.unmount());
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1);
  assert.match(logged[0], /app_user_permissions\.read/);
});

test('a failure after subscribing (transport unreachable) moves the status to error', async () => {
  const out: { state?: any } = {};
  const errors: any[] = [];
  const r = render(<MoziaProvider config={config}><Harness out={out} onError={(e) => errors.push(e)} /></MoziaProvider>);
  await flush();
  act(() => FakePusher.all.at(-1)!.connection.emit('state_change', { previous: 'connecting', current: 'unavailable' }));
  assert.equal(out.state.status, 'error');
  assert.equal(errors[0].code, 'REALTIME_TRANSPORT_UNAVAILABLE');
  act(() => r.unmount());
  await flush();
});

test('after a transport outage, re-joining restores subscribed and clears the error', async () => {
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} onError={() => {}} /></MoziaProvider>);
  await flush();
  const ch = channel();
  const conn = FakePusher.all.at(-1)!.connection;
  act(() => ch.emit('pusher:subscription_succeeded', {}));
  act(() => conn.emit('state_change', { previous: 'connected', current: 'unavailable' }));
  assert.equal(out.state.status, 'error');

  // pusher-js re-subscribes on reconnect, which emits the success event again.
  act(() => conn.emit('state_change', { previous: 'unavailable', current: 'connected' }));
  act(() => ch.emit('pusher:subscription_succeeded', {}));
  assert.equal(out.state.status, 'subscribed');
  assert.equal(out.state.error, null);

  act(() => ch.emit('record.created', event('record.created', 7, 'after')));
  assert.deepEqual(out.state.records.map((x: any) => x.id), [7]);
  act(() => r.unmount());
  await flush();
});

test('a refused channel stays in error even if a join event follows', async () => {
  const out: { state?: any } = {};
  const r = render(<MoziaProvider config={config}><Harness out={out} onError={() => {}} /></MoziaProvider>);
  await flush();
  const ch = channel();
  act(() => ch.emit('pusher:subscription_succeeded', {}));
  act(() => ch.emit('pusher:subscription_error', { type: 'AuthError', status: 403 }));
  assert.equal(out.state.status, 'error');
  act(() => ch.emit('pusher:subscription_succeeded', {}));
  assert.equal(out.state.status, 'error', 'a permanent refusal is not recoverable');
  assert.equal(out.state.error.code, 'FORBIDDEN');
  act(() => r.unmount());
  await flush();
});

test('a failed release on unmount is not an unhandled rejection', async () => {
  unsubscribeStatus = 401;
  const unhandled: unknown[] = [];
  const onUnhandled = (e: unknown) => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const r = render(<MoziaProvider config={config}><Harness out={{}} /></MoziaProvider>);
    await flush();
    act(() => r.unmount());
    await flush();
    await new Promise((res) => setTimeout(res, 20));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.equal(calls.filter((c) => c.path.endsWith('/unsubscribe')).length, 1);
  assert.deepEqual(unhandled, []);
});

// --- client lifecycle, errors and server-key features through the provider --------------

test('a provider without Reverb options reports REALTIME_NOT_CONFIGURED through status, and sends nothing', async () => {
  const out: { state?: any } = {};
  const errors: any[] = [];
  const bare = { serverURL: 'https://mozia.test', appKey: 'mz_js_key' };
  const r = render(<MoziaProvider config={bare}><Harness out={out} onError={(e) => errors.push(e)} /></MoziaProvider>);
  await flush();
  assert.equal(out.state.status, 'error');
  assert.equal(out.state.error.code, 'REALTIME_NOT_CONFIGURED');
  assert.equal(errors.length, 1);
  assert.equal(calls.length, 0, 'no REST subscribe');
  assert.equal(FakePusher.all.length, 0, 'no socket');
  act(() => r.unmount());
});

test('a non-numeric app id surfaces INVALID_ARGUMENT through status, and sends nothing', async () => {
  const out: { state?: any } = {};
  const Bad = () => { out.state = useLiveQueryState('my-app', 'notes', { onError: () => {} }); return null; };
  const r = render(<MoziaProvider config={config}><Bad /></MoziaProvider>);
  await flush();
  assert.equal(out.state.status, 'error');
  assert.equal(out.state.error.code, 'INVALID_ARGUMENT');
  assert.equal(calls.length, 0);
  act(() => r.unmount());
});

test('push and functions through useMozia fail locally with CLIENT_UNSUPPORTED and send nothing', async () => {
  let client!: InstanceType<typeof sdk.Mozia>;
  const Probe = () => { client = useMozia(); return null; };
  const r = render(<MoziaProvider config={{ ...config, sessionToken: 'tok' }}><Probe /></MoziaProvider>);
  for (const call of [
    () => client.push.send(1, { title: 't', body: 'b' }),
    () => client.push.register(1, { device_token: 'd', device_type: 'ios' }),
    () => client.functions.invoke(1, 'f'),
  ]) {
    await assert.rejects(call, (e: any) => e instanceof sdk.MoziaError && e.code === 'CLIENT_UNSUPPORTED' && e.status === 0);
  }
  assert.equal(calls.length, 0);
  act(() => r.unmount());
});

test('requests through useMozia carry the app key and session; failures are typed MoziaErrors', async () => {
  let client!: InstanceType<typeof sdk.Mozia>;
  const Probe = () => { client = useMozia(); return null; };
  const r = render(<MoziaProvider config={{ ...config, sessionToken: 'tok' }}><Probe /></MoziaProvider>);
  await client.auth.me(1);
  assert.equal(calls.at(-1)!.path, '/api/apps/1/auth/me');
  assert.equal(calls.at(-1)!.headers['X-Mozia-App-Key'], 'mz_js_key');
  assert.equal(calls.at(-1)!.headers['X-Mozia-Session-Token'], 'tok');

  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => ({
      ok: false, status: 429, headers: { get: (k: string) => (k === 'Retry-After' ? '7' : null) },
      json: async () => { throw new SyntaxError('Unexpected token <'); },
    })) as unknown as typeof fetch;
    await assert.rejects(() => client.records.query(1, 3), (e: any) =>
      e instanceof sdk.MoziaError && e.status === 429 && e.code === 'RATE_LIMIT' && e.retryAfter === 7);
    globalThis.fetch = (async () => { throw new TypeError('Network request failed'); }) as unknown as typeof fetch;
    await assert.rejects(() => client.records.query(1, 3), (e: any) => e.code === 'NETWORK_ERROR' && e.status === 0);
  } finally {
    globalThis.fetch = original;
  }
  act(() => r.unmount());
});

test('timeoutMs is part of the client identity: changing it gives consumers a new client', () => {
  const clients: unknown[] = [];
  const Probe = () => { clients.push(useMozia()); return null; };
  const r = render(<MoziaProvider config={{ ...config, timeoutMs: 1000 }}><Probe /></MoziaProvider>);
  act(() => r.update(<MoziaProvider config={{ ...config, timeoutMs: 1000 }}><Probe /></MoziaProvider>));
  assert.equal(new Set(clients).size, 1, 'same values, same client');
  act(() => r.update(<MoziaProvider config={{ ...config, timeoutMs: 5000 }}><Probe /></MoziaProvider>));
  assert.equal(new Set(clients).size, 2, 'a new timeout must reach the client');
  act(() => r.unmount());
});

test('remounting the provider starts a fresh client; the old subscription is released once', async () => {
  const out: { state?: any } = {};
  const r1 = render(<MoziaProvider config={config}><Harness out={out} onError={() => {}} /></MoziaProvider>);
  await flush();
  act(() => r1.unmount());
  await flush();
  const r2 = render(<MoziaProvider config={config}><Harness out={out} onError={() => {}} /></MoziaProvider>);
  await flush();
  assert.equal(calls.filter((c) => c.path.endsWith('/realtime/subscribe')).length, 2);
  assert.equal(calls.filter((c) => c.path.endsWith('/realtime/unsubscribe')).length, 1);
  assert.equal(FakePusher.all.length, 2);
  assert.equal(FakePusher.all[0].disconnected, true, 'the first socket is closed');
  assert.equal(FakePusher.all[1].disconnected, false);
  act(() => r2.unmount());
  await flush();
  assert.equal(calls.filter((c) => c.path.endsWith('/realtime/unsubscribe')).length, 2);
});

// --- Core 1.1.2 write receipt (SDK-0 contract T1) through the provider's client ----------

test('a write receipt reaches the app through useMozia, and isReadable tells it apart', async () => {
  let client!: InstanceType<typeof sdk.Mozia>;
  const Probe = () => { client = useMozia(); return null; };
  const r = render(<MoziaProvider config={{ ...config, sessionToken: 'tok' }}><Probe /></MoziaProvider>);
  const receipt = { id: 42, app_id: 1, collection_id: 3, readable: false, created_at: 't', updated_at: 't' };
  const original = globalThis.fetch;
  try {
    globalThis.fetch = (async () => ({
      ok: true, status: 201, headers: { get: () => null }, json: async () => ({ success: true, data: receipt }),
    })) as unknown as typeof fetch;
    const res = await client.records.create(1, 3, { body: 'hi' });
    assert.deepEqual(res.data, receipt);
    assert.equal(sdk.isReadable(res.data), false);

    globalThis.fetch = (async () => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ success: true, data: { id: 42, app_id: 1, collection_id: 3, data: [], created_at: 't', updated_at: 't' } }),
    })) as unknown as typeof fetch;
    const got = await client.records.get(1, 3, 42);
    assert.equal(sdk.isReadable(got.data), true);
    assert.deepEqual(got.data.data, {});
  } finally {
    globalThis.fetch = original;
  }
  act(() => r.unmount());
});
