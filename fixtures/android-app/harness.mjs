// Host side of the Android app test (scripts/android-app-e2e.sh run).
//
//   node harness.mjs <core-url> <reverb-key> <reverb-port> <out-dir> [timeout-seconds]
//
// 1. Provisions a throwaway developer, app, public client key and collection on the
//    DISPOSABLE Core at <core-url>, over its real HTTP API (as test/live does).
// 2. Serves the app on 127.0.0.1:18150 (the emulator reaches it through `adb reverse`):
//    GET /config, POST /step, POST /done.
// 3. Writes <out-dir>/results.json and exits 0 only if the app reported every REQUIRED step,
//    each passed, and nothing else failed. Exits 1 otherwise, or when the app has not
//    reported /done in time.
//
// The keys exist only on that disposable instance and are not written to <out-dir>.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [CORE, REVERB_KEY, REVERB_PORT, OUT, TIMEOUT = '600'] = process.argv.slice(2);
if (!CORE || !REVERB_KEY || !REVERB_PORT || !OUT) {
  console.error('usage: node harness.mjs <core-url> <reverb-key> <reverb-port> <out-dir> [timeout-seconds]');
  process.exit(2);
}
const PORT = 18150;
// What the app must report, in order. A step the app skipped counts as failed.
const REQUIRED = [
  'app-startup',
  'hermes-engine',
  'harness-config',
  'provider-init',
  'auth-signup',
  'auth-login',
  'provider-session',
  'records-query-params',
  'error-not-found',
  'error-invalid-key',
  'error-network',
  'realtime-subscribe',
  'realtime-event',
  'realtime-unsubscribe-on-unmount',
  'file-upload-blob',
  'file-upload-uri',
  'file-download',
  'file-not-found',
  'auth-logout',
];

async function provision(base) {
  const cookies = {};
  const jar = () => Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const absorb = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [kv] = c.split(';');
      const i = kv.indexOf('=');
      cookies[kv.slice(0, i)] = kv.slice(i + 1);
    }
  };
  const web = async (p, body) => {
    const res = await fetch(base + p, {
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
  const reg = await web('/register', {
    name: 'RN Emulator Dev', email: `rn-dev-${tag}@example.com`, password: 'Password123!', password_confirmation: 'Password123!',
  });
  if (![200, 201, 204, 302].includes(reg.status)) throw new Error(`register -> ${reg.status}`);
  const app = await (await web('/api/apps', { name: `RN Emulator ${tag}` })).json();
  const appId = Number(app?.data?.id ?? app?.id);
  if (!appId) throw new Error(`create app -> ${JSON.stringify(app)?.slice(0, 200)}`);
  const key = await (await web(`/api/apps/${appId}/keys`, { key_type: 'client_key' })).json();
  const clientKey = key?.data?.raw_key ?? key?.raw_key;
  if (!clientKey) throw new Error('client key not minted');
  const collectionName = 'rnnotes';
  const col = await (await web(`/api/apps/${appId}/collections`, {
    name: collectionName, app_user_permissions: { create: true, read: true, update: true, delete: true },
  })).json();
  const collectionId = Number(col?.data?.id ?? col?.id);
  if (!collectionId) throw new Error(`create collection -> ${JSON.stringify(col)?.slice(0, 200)}`);
  return { appId, clientKey, collectionId, collectionName };
}

fs.mkdirSync(OUT, { recursive: true });
const env = await provision(CORE);
// The emulator reaches Core, Reverb and this harness as localhost through `adb reverse`.
const config = {
  base: `http://localhost:${new URL(CORE).port}`,
  appId: env.appId,
  clientKey: env.clientKey,
  collectionId: env.collectionId,
  collectionName: env.collectionName,
  reverbKey: REVERB_KEY,
  reverbHost: 'localhost',
  reverbPort: Number(REVERB_PORT),
};
console.log(`harness: provisioned app ${env.appId}, collection ${env.collectionId} on ${CORE}`);

const steps = [];
const startedAt = new Date().toISOString();
let finished = false;

function verdict(done) {
  const byName = new Map(steps.map((s) => [s.step, s]));
  const missing = REQUIRED.filter((name) => !byName.has(name));
  const failed = steps.filter((s) => !s.ok).map((s) => s.step);
  const unexpected = steps.map((s) => s.step).filter((name) => !REQUIRED.includes(name));
  const passed = done !== null && missing.length === 0 && failed.length === 0 && unexpected.length === 0;
  return { passed, required: REQUIRED.length, reported: steps.length, missing, failed, unexpected };
}

function finish(done, reason) {
  if (finished) return;
  finished = true;
  const v = verdict(done);
  const results = {
    schema: 'mozia-react-native/android-app-e2e/v1',
    startedAt,
    finishedAt: new Date().toISOString(),
    core: CORE,
    reason,
    verdict: v,
    appSummary: done?.summary ?? null,
    steps,
  };
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  // The same verdict as JUnit for CircleCI's test view: one testcase per required step (a
  // missing one fails), plus any step the app reported that is not required.
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const cases = [...REQUIRED, ...v.unexpected].map((name) => {
    const s = steps.find((x) => x.step === name);
    const why = !s ? 'not reported by the app' : !s.ok ? JSON.stringify(s.detail) : null;
    return `    <testcase classname="android-app-e2e" name="${esc(name)}">${why ? `<failure message="${esc(why)}"/>` : ''}</testcase>`;
  });
  const failures = cases.filter((c) => c.includes('<failure')).length;
  fs.mkdirSync(path.join(OUT, 'junit'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'junit', 'android-app-e2e.xml'),
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  <testsuite name="android-app-e2e" tests="${cases.length}" failures="${failures}" errors="0" skipped="0">\n${cases.join('\n')}\n  </testsuite>\n</testsuites>\n`);
  for (const s of steps) console.log(`${s.ok ? 'PASS' : 'FAIL'} ${s.step} ${JSON.stringify(s.detail)}`);
  console.log(`harness: ${reason}; ${v.reported} steps reported, ${v.required} required; missing [${v.missing.join(', ')}], failed [${v.failed.join(', ')}], unexpected [${v.unexpected.join(', ')}]`);
  console.log(v.passed ? 'harness: PASSED' : 'harness: FAILED');
  server.close();
  process.exit(v.passed ? 0 : 1);
}

const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.setEncoding('utf8');
  req.on('data', (c) => { data += c; });
  req.on('end', () => { try { resolve(JSON.parse(data || 'null')); } catch (e) { reject(e); } });
  req.on('error', reject);
});

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/config') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(config));
      return;
    }
    if (req.method === 'POST' && req.url === '/step') {
      const entry = await readBody(req);
      steps.push({ step: String(entry.step), ok: entry.ok === true, detail: entry.detail ?? null, at: new Date().toISOString() });
      console.log(`step: ${entry.ok === true ? 'PASS' : 'FAIL'} ${entry.step}`);
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'POST' && req.url === '/done') {
      const done = await readBody(req);
      res.writeHead(204).end();
      setTimeout(() => finish(done, 'the app reported done'), 100);
      return;
    }
    res.writeHead(404).end();
  } catch (e) {
    res.writeHead(400).end(String(e));
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`harness: listening on 127.0.0.1:${PORT}, waiting up to ${TIMEOUT}s`));
setTimeout(() => finish(null, `timed out after ${TIMEOUT}s without /done`), Number(TIMEOUT) * 1000).unref();
// Keep the process alive until /done or the timeout.
setInterval(() => {}, 1 << 30);
