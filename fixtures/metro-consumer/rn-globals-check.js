// Runs @mozia/js query building against React Native's OWN URLSearchParams, the global React
// Native installs (Libraries/Core/setUpXHR.js) in place of the WHATWG one. Hermes has none of
// its own, so this is the class every app gets. Its set/get/has/delete/sort throw "not
// implemented"; only the constructor, append and toString work.
//
//   node rn-globals-check.js        (in the metro-consumer work dir, after its npm install)
//
// The class is compiled from node_modules/react-native with the React Native Babel preset and
// installed as globalThis.URLSearchParams; fetch is replaced by a recorder. This runs on Node,
// not Hermes: it checks the SDK against React Native's implementation of the API, not the
// engine (the Hermes compile in scripts/metro-bundle-check.sh covers the engine's syntax).
const babel = require('@babel/core');

const WhatwgURLSearchParams = globalThis.URLSearchParams;
const file = require.resolve('react-native/Libraries/Blob/URLSearchParams.js');
const { code } = babel.transformFileSync(file, {
  babelrc: false,
  configFile: false,
  presets: [require.resolve('@react-native/babel-preset')],
});
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const RNURLSearchParams = mod.exports.URLSearchParams;

let failed = 0;
const check = (name, pass, info = '') => {
  if (!pass) failed += 1;
  console.log(`${pass ? 'ok' : 'not ok'} - ${name}${info ? ` # ${info}` : ''}`);
};

async function main() {
  // The premise: this really is React Native's partial class.
  let setError = null;
  try { new RNURLSearchParams().set('a', 'b'); } catch (e) { setError = e.message; }
  check('React Native URLSearchParams.set throws (the premise)', setError === 'URLSearchParams.set is not implemented', setError);

  globalThis.URLSearchParams = RNURLSearchParams;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    return new Response(JSON.stringify({ data: [], meta: {} }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const { Mozia } = await import('@mozia/js');
  const mozia = new Mozia({ serverURL: 'https://mozia.example', appKey: 'pk', sessionToken: 'st' });
  const where = { title: 'مرحبا & a+b = c?#/% ✓' };

  try {
    await mozia.records.query(1, 2, { where, order: '-created_at', limit: 5, skip: 10, includeTotal: false });
    const q = new WhatwgURLSearchParams(urls.at(-1).split('?')[1] ?? '');
    check('records.query builds its query string with React Native URLSearchParams',
      q.get('where') === JSON.stringify(where) && q.get('order') === '-created_at' && q.get('limit') === '5' &&
        q.get('skip') === '10' && q.get('includeTotal') === 'false',
      urls.at(-1));
  } catch (e) {
    check('records.query builds its query string with React Native URLSearchParams', false, `${e?.name}: ${e?.message}`);
  }

  try {
    await mozia.records.query(1, 2, { cursor: 'abc==', cursorDirection: 'prev' });
    const q = new WhatwgURLSearchParams(urls.at(-1).split('?')[1] ?? '');
    check('records.query cursor paging with React Native URLSearchParams',
      q.get('cursor') === 'abc==' && q.get('cursorDirection') === 'prev', urls.at(-1));
  } catch (e) {
    check('records.query cursor paging with React Native URLSearchParams', false, `${e?.name}: ${e?.message}`);
  }

  try {
    await mozia.records.query(1, 2);
    check('records.query without parameters sends no query string', urls.at(-1).endsWith('/collections/2/records'), urls.at(-1));
  } catch (e) {
    check('records.query without parameters sends no query string', false, `${e?.name}: ${e?.message}`);
  }

  try {
    await mozia.files.list(1, 20, 40);
    const q = new WhatwgURLSearchParams(urls.at(-1).split('?')[1] ?? '');
    check('files.list builds its query string with React Native URLSearchParams', q.get('limit') === '20' && q.get('skip') === '40', urls.at(-1));
  } catch (e) {
    check('files.list builds its query string with React Native URLSearchParams', false, `${e?.name}: ${e?.message}`);
  }

  console.log(`# react-native ${require('react-native/package.json').version}, @mozia/js ${require('@mozia/js/package.json').version}`);
  console.log(`# checks failed: ${failed}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
