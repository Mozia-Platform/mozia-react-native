// B3 — React Native push surface over the @mozia/js candidate.
// WRITTEN, NOT EXECUTED here (static-checks-only phase).
//
// These assert the RN consumer's view of the push contract: the client exposes session-scoped
// installation self-management (inherited from @mozia/js), client-side sending stays
// CLIENT_UNSUPPORTED, no server key is ever used, MoziaServer is NOT re-exported for mobile, and
// the package imports with React Native's require() interop.
//
// They need the unreleased @mozia/js CANDIDATE (which adds `installations`). Pin it with
// `node scripts/use-js-candidate.mjs` first; against the published 0.3.0/0.4.0 they self-skip.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Mozia, MoziaError } from '../src/index';
import * as sdk from '../src/index';

function client(session?: string) {
  return new Mozia({ serverURL: 'https://mozia.test', appKey: 'mz_js_public_key', sessionToken: session });
}

const hasCandidate = typeof (client() as any).installations?.register === 'function';
const needsCandidate = { skip: hasCandidate ? false : 'requires the @mozia/js candidate (run scripts/use-js-candidate.mjs)' };

test('client-side push.send stays CLIENT_UNSUPPORTED and sends no request (no privileged send on mobile)', async () => {
  await assert.rejects(
    () => (client('sess') as any).push.send(1, { title: 't', body: 'b' }),
    (e: unknown) => e instanceof MoziaError && e.status === 0 && e.code === 'CLIENT_UNSUPPORTED',
  );
});

test('the client exposes session-scoped installation self-management', needsCandidate, () => {
  const c = client('sess') as any;
  assert.equal(typeof c.installations.register, 'function');
  assert.equal(typeof c.installations.updateToken, 'function');
  assert.equal(typeof c.installations.updateMetadata, 'function');
  assert.equal(typeof c.installations.remove, 'function');
});

test('installation self-management requires a session: without one it rejects locally, no network', needsCandidate, async () => {
  const c = client() as any; // no session
  await assert.rejects(
    () => c.installations.register(1, { deviceToken: 't', deviceType: 'ios' }),
    (e: unknown) => e instanceof MoziaError && e.status === 0 && e.code === 'UNAUTHENTICATED',
  );
});

test('MoziaServer is NOT re-exported from @mozia/react-native (privileged send stays server-only)', () => {
  assert.equal((sdk as Record<string, unknown>).MoziaServer, undefined);
});

test('the push-token lifecycle helpers are exported for React Native consumers', () => {
  assert.equal(typeof sdk.MoziaPushTokenManager, 'function');
  assert.equal(typeof sdk.createPushTokenManager, 'function');
  assert.equal(typeof sdk.usePushToken, 'function');
});

test('the client is still the @mozia/js client (withSession, instanceof) — existing API compatibility', () => {
  const c = client();
  assert.ok(c instanceof Mozia);
  const withSession = c.withSession('sess-xyz');
  assert.ok(withSession instanceof Mozia);
  assert.equal(withSession.config.sessionToken, 'sess-xyz');
  // The React Native file-upload adaptation is preserved across withSession.
  assert.equal(typeof c.files.upload, 'function');
});
