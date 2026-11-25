// Bundles index.js with Metro for one platform, the way `react-native bundle` does, without
// the React Native CLI: node bundle.js <android|ios> <out-file>
const path = require('path');
const Metro = require('metro');

async function main() {
  const [platform, out] = process.argv.slice(2);
  if (!platform || !out) throw new Error('usage: node bundle.js <android|ios> <out-file>');
  const config = await Metro.loadConfig({ cwd: __dirname, config: path.join(__dirname, 'metro.config.js') });
  await Metro.runBuild(config, {
    entry: 'index.js',
    platform,
    dev: false,
    minify: true,
    out,
    sourceMap: false,
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
