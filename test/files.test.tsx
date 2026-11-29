// files.upload on React Native. React Native's FormData sends an object part only when it is
// a { uri, name, type } reference; a Blob part is rejected by the native networking module
// ("Unrecognized FormData part." on Android) and the request fails with NETWORK_ERROR. That
// was seen on an Android emulator (scripts/android-app-e2e.sh). Here React Native's FormData
// and FileReader are reproduced in Node, and the request is recorded; no server, no device.
import test, { afterEach, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';

let sdk: typeof import('../src/index');
let js: typeof import('@mozia/js');
let TestRenderer: typeof import('react-test-renderer');

before(async () => {
  sdk = await import('../src/index');
  // The same module instance src/ gets: tsx loads @mozia/js for src/ through require(), and a
  // dynamic import() here would load a second copy whose classes are different objects.
  js = require('@mozia/js');
  TestRenderer = (await import('react-test-renderer')).default as unknown as typeof import('react-test-renderer');
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

// React Native's FormData (Libraries/Network/FormData.js): append(key, value), no filename
// argument; getParts() turns an object value into a part by spreading it.
class RNFormData {
  _parts: Array<[string, unknown]> = [];
  append(key: string, value: unknown) { this._parts.push([key, value]); }
}

// React Native's FileReader reads a Blob through the native BlobModule; readAsDataURL gives a
// base64 data: URI.
class RNFileReader {
  result: string | null = null;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  error: Error | null = null;
  readAsDataURL(blob: Blob) {
    blob.arrayBuffer().then((buf) => {
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(buf).toString('base64')}`;
      this.onload?.();
    });
  }
}

const saved: Record<string, PropertyDescriptor | undefined> = {};
const swap = (name: string, value: unknown) => {
  if (!(name in saved)) saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
};
let sent: Array<{ url: string; body: any; headers: Record<string, string> }>;

function onReactNative() {
  swap('navigator', { product: 'ReactNative' });
  swap('FormData', RNFormData);
  swap('FileReader', RNFileReader);
}

beforeEach(() => {
  sent = [];
  swap('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: init.body, headers: init.headers as Record<string, string> });
    return { ok: true, status: 201, headers: { get: () => null }, json: async () => ({ success: true, data: { id: 7 } }) };
  });
});

afterEach(() => {
  for (const [name, desc] of Object.entries(saved)) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete (globalThis as any)[name];
    delete saved[name];
  }
});

const config = { serverURL: 'https://mozia.test', appKey: 'mz_client', sessionToken: 'tok' };
const parts = () => (sent.at(-1)!.body as RNFormData)._parts;

test('on React Native a Blob is sent as a { uri, name, type } part with its bytes in a data: URI', async () => {
  onReactNative();
  const mozia = new sdk.Mozia(config);
  const res = await mozia.files.upload(1, new Blob(['hello'], { type: 'text/plain' }), 'hello.txt');
  assert.equal(res.data.id, 7);
  assert.equal(sent.at(-1)!.url, 'https://mozia.test/api/apps/1/files');
  assert.deepEqual(parts(), [['file', { uri: `data:text/plain;base64,${Buffer.from('hello').toString('base64')}`, name: 'hello.txt', type: 'text/plain' }]]);
});

test('on React Native a Blob without a type or filename gets application/octet-stream and "file"', async () => {
  onReactNative();
  await new sdk.Mozia(config).files.upload(1, new Blob([new Uint8Array([0, 255])]));
  assert.deepEqual(parts(), [['file', { uri: 'data:application/octet-stream;base64,AP8=', name: 'file', type: 'application/octet-stream' }]]);
});

test('a { uri, name, type } file reference is sent as it is; a filename argument renames it', async () => {
  onReactNative();
  const mozia = new sdk.Mozia(config);
  await mozia.files.upload(1, { uri: 'file:///data/photo.jpg', name: 'photo.jpg', type: 'image/jpeg' });
  assert.deepEqual(parts(), [['file', { uri: 'file:///data/photo.jpg', name: 'photo.jpg', type: 'image/jpeg' }]]);
  await mozia.files.upload(1, { uri: 'content://media/1', name: 'x.png', type: 'image/png' }, 'avatar.png', { acl: { public_read: true } } as any);
  assert.deepEqual(parts(), [
    ['file', { uri: 'content://media/1', name: 'avatar.png', type: 'image/png' }],
    ['acl', JSON.stringify({ public_read: true })],
  ]);
});

test('a file reference without a type is refused locally (Android rejects such a part); nothing is sent', async () => {
  onReactNative();
  const mozia = new sdk.Mozia(config);
  for (const bad of [{ uri: 'file:///a', name: 'a' }, { uri: '', name: 'a', type: 'text/plain' }]) {
    await assert.rejects(() => mozia.files.upload(1, bad as any),
      (e: any) => e instanceof sdk.MoziaError && e.code === 'INVALID_ARGUMENT' && e.status === 0);
  }
  assert.equal(sent.length, 0);
});

test('outside React Native a Blob goes to FormData unchanged, as in @mozia/js', async () => {
  const blob = new Blob(['web'], { type: 'text/plain' });
  await new sdk.Mozia(config).files.upload(1, blob, 'web.txt');
  const form = sent.at(-1)!.body as FormData;
  const file = form.get('file') as File;
  assert.equal(file.name, 'web.txt');
  assert.equal(await file.text(), 'web');
});

test('the client is still the @mozia/js client, withSession keeps the React Native upload, and the provider builds it', async () => {
  onReactNative();
  const mozia = new sdk.Mozia(config);
  assert.ok(mozia instanceof js.Mozia);
  const next = mozia.withSession('tok_2');
  assert.ok(next instanceof sdk.Mozia);
  assert.equal(next.config.sessionToken, 'tok_2');
  await next.files.upload(1, new Blob(['x'], { type: 'text/plain' }), 'x.txt');
  assert.equal((parts()[0][1] as any).uri, `data:text/plain;base64,${Buffer.from('x').toString('base64')}`);
  assert.equal(sent.at(-1)!.headers['X-Mozia-Session-Token'], 'tok_2');

  let seen: unknown;
  const Probe = () => { seen = sdk.useMozia(); return null; };
  let r!: ReturnType<typeof TestRenderer.create>;
  TestRenderer.act(() => { r = TestRenderer.create(<sdk.MoziaProvider config={config}><Probe /></sdk.MoziaProvider>); });
  assert.ok(seen instanceof sdk.Mozia);
  TestRenderer.act(() => r.unmount());
});
