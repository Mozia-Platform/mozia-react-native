// B3 — React Native push-token lifecycle (MoziaPushTokenManager).
// WRITTEN, NOT EXECUTED here (static-checks-only phase).
//
// These exercise the hard part of client push on mobile: coordinating an async device token with
// an async auth session without a server key, and without a stale callback ever binding a token to
// the wrong session. A FAKE session-scoped client stands in for @mozia/js's `installations`; no
// network, no device, no provider. Only `MoziaError` is taken from @mozia/js (it is the real one).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MoziaPushTokenManager } from '../src/pushToken';
import { MoziaError } from '@mozia/js';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function defer<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

interface FakeOpts {
  registerImpl?: (appId: unknown, params: any) => Promise<any>;
  updateImpl?: (appId: unknown, token: string) => Promise<any>;
  removeImpl?: (appId: unknown) => Promise<any>;
}

function fakeClient(opts: FakeOpts = {}) {
  const calls = { register: [] as any[], updateToken: [] as any[], remove: [] as any[] };
  const installations = {
    register: async (appId: unknown, params: any) => {
      calls.register.push({ appId, params });
      if (opts.registerImpl) return opts.registerImpl(appId, params);
      return { success: true, data: { id: 1, device_type: params.deviceType, device_token_suffix: String(params.deviceToken).slice(-6) } };
    },
    updateToken: async (appId: unknown, token: string) => {
      calls.updateToken.push({ appId, token });
      if (opts.updateImpl) return opts.updateImpl(appId, token);
      return { success: true, data: { id: 1, device_token_suffix: token.slice(-6) } };
    },
    remove: async (appId: unknown) => {
      calls.remove.push({ appId });
      if (opts.removeImpl) return opts.removeImpl(appId);
      return { success: true, message: 'Installation removed.' };
    },
  };
  // Only `installations` is used by the manager; cast past the full Mozia surface.
  return { client: { installations } as any, calls };
}

function manager(extra: Record<string, unknown> = {}, onRegistered?: any, onError?: any) {
  return new MoziaPushTokenManager({ appId: 1, deviceType: 'ios', pushType: 'apns', onRegistered, onError, ...extra });
}

test('registers the device once a session and a token are both present', async () => {
  const { client, calls } = fakeClient();
  const registered: any[] = [];
  const m = manager({}, (i: any) => registered.push(i));

  m.setToken('fcm-token-123456');
  m.setClient(client);
  await m.whenIdle();

  assert.equal(calls.register.length, 1);
  assert.equal(calls.register[0].params.deviceToken, 'fcm-token-123456');
  assert.equal(calls.register[0].params.deviceType, 'ios');
  assert.equal(calls.register[0].params.pushType, 'apns');
  assert.equal(registered.length, 1);
  assert.equal(m.isRegistered, true);
});

test('a token obtained before authentication is held and registered after login', async () => {
  const { client, calls } = fakeClient();
  const m = manager();

  m.setToken('early-token-abcdef'); // no client yet
  await m.whenIdle();
  assert.equal(calls.register.length, 0); // nothing sent without a session

  m.setClient(client);
  await m.whenIdle();
  assert.equal(calls.register.length, 1);
  assert.equal(calls.register[0].params.deviceToken, 'early-token-abcdef');
});

test('a token refresh within the same session rotates in place (PATCH), not a second register', async () => {
  const { client, calls } = fakeClient();
  const m = manager();
  m.setToken('old-token-000001');
  m.setClient(client);
  await m.whenIdle();

  m.setToken('new-token-000002'); // provider refresh
  await m.whenIdle();

  assert.equal(calls.register.length, 1);          // only the initial registration
  assert.equal(calls.updateToken.length, 1);        // rotation
  assert.equal(calls.updateToken[0].token, 'new-token-000002');
});

test('account switch: a new session (new client) registers afresh rather than rotating', async () => {
  const a = fakeClient();
  const b = fakeClient();
  const m = manager();
  m.setToken('shared-token-xyz789');
  m.setClient(a.client);
  await m.whenIdle();

  // User B logs in on the same device: the provider hands down a new client.
  m.setClient(b.client);
  await m.whenIdle();

  assert.equal(a.calls.register.length, 1);
  assert.equal(b.calls.register.length, 1);         // registered against the NEW session
  assert.equal(b.calls.updateToken.length, 0);      // not treated as a rotation
});

test('remove() performs current-device logout cleanup and is idempotent when nothing is there', async () => {
  const { client, calls } = fakeClient();
  const m = manager();
  m.setToken('tok-123456');
  m.setClient(client);
  await m.whenIdle();

  await m.remove();
  assert.equal(calls.remove.length, 1);
  assert.equal(m.isRegistered, false);

  // No client (logged out): remove is a no-op, never throws.
  const m2 = manager();
  await assert.doesNotReject(() => m2.remove());
});

test('missing authentication is not surfaced as an error (UNAUTHENTICATED is swallowed)', async () => {
  const errors: unknown[] = [];
  const { client } = fakeClient({
    registerImpl: async () => { throw new MoziaError('no session', 0, 'UNAUTHENTICATED'); },
  });
  const m = manager({}, undefined, (e: unknown) => errors.push(e));
  m.setToken('tok-123456');
  m.setClient(client);
  await m.whenIdle();

  assert.equal(errors.length, 0);     // not a fatal error — a real session change re-drives it
  assert.equal(m.isRegistered, false);
});

test('a 409 ownership conflict surfaces through onError (device is never silently "registered")', async () => {
  const errors: unknown[] = [];
  const { client } = fakeClient({
    registerImpl: async () => { throw new MoziaError('owned by another user', 409, 'INSTALLATION_OWNERSHIP_CONFLICT'); },
  });
  const m = manager({}, undefined, (e: unknown) => errors.push(e));
  m.setToken('someone-elses-token');
  m.setClient(client);
  await m.whenIdle();

  assert.equal(errors.length, 1);
  assert.ok(errors[0] instanceof MoziaError && (errors[0] as MoziaError).code === 'INSTALLATION_OWNERSHIP_CONFLICT');
  assert.equal(m.isRegistered, false);
});

test('a stale in-flight registration is discarded when the session changes mid-flight', async () => {
  const gate = defer<any>();
  const registered: any[] = [];
  const a = fakeClient({ registerImpl: () => gate.promise }); // A's register hangs
  const b = fakeClient();                                     // B resolves normally
  const m = manager({}, (i: any) => registered.push(i));

  m.setToken('tok-stale-1');
  m.setClient(a.client);         // starts register against A (in flight, gated)
  m.setClient(b.client);         // session switches before A resolves
  gate.resolve({ success: true, data: { id: 99, device_token_suffix: 'stale1' } }); // A finally resolves
  await m.whenIdle();

  // A's late result is discarded; the device is registered against B exactly once.
  assert.equal(b.calls.register.length, 1);
  assert.equal(registered.length, 1);
  assert.equal(registered[0].id, 1); // B's row, not A's stale id 99
});

test('a token refresh during an in-flight registration rotates in place (no duplicate row)', async () => {
  const gate = defer<void>();
  const { client, calls } = fakeClient({
    registerImpl: (_a, p) => gate.promise.then(() => ({ success: true, data: { id: 1, device_token_suffix: String(p.deviceToken).slice(-6) } })),
  });
  const m = manager();
  m.setClient(client);
  m.setToken('rapid-token-1');     // register(t1) is dispatched...
  await Promise.resolve();          // ...and reaches the in-flight await
  m.setToken('rapid-token-2');     // a second refresh arrives while t1 is still registering
  gate.resolve();
  await m.whenIdle();

  // Exactly one register (t1) followed by one in-place rotation (t2) — never two registrations,
  // which would create a second installation row in Core for the same device.
  assert.equal(calls.register.length, 1);
  assert.equal(calls.register[0].params.deviceToken, 'rapid-token-1');
  assert.equal(calls.updateToken.length, 1);
  assert.equal(calls.updateToken[0].token, 'rapid-token-2');
  assert.equal(m.currentToken, 'rapid-token-2');
});

test('two tokens arriving before any sync runs collapse to a single registration of the latest', async () => {
  const { client, calls } = fakeClient();
  const m = manager();
  m.setClient(client);
  m.setToken('batch-token-1');
  m.setToken('batch-token-2');     // both before the first sync does real work
  await m.whenIdle();

  assert.equal(calls.register.length, 1);
  assert.equal(calls.register[0].params.deviceToken, 'batch-token-2'); // coalesced to the latest
  assert.equal(calls.updateToken.length, 0);
});

test('setToken(null) forgets the token so a later session does not re-register a dead token', async () => {
  const { client, calls } = fakeClient();
  const m = manager();
  m.setToken('tok-abcdef');
  m.setToken(null); // provider revoked it before login
  m.setClient(client);
  await m.whenIdle();
  assert.equal(calls.register.length, 0);
});
