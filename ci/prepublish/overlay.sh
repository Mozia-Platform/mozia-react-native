#!/usr/bin/env bash
# CI-only (branch ci/rn-qualify-js-candidate-01, never merged): replace the registry @mozia/js
# that `npm ci` installed with the unpublished 0.4.0 candidate packed by mozia-js sdk-checks,
# after checking it is byte-for-byte the tarball that job recorded. package.json and
# package-lock.json are left as they are (--no-save).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tgz="$here/mozia-js-candidate.tgz"
[ -f "$tgz" ] || { echo "missing ci/prepublish/mozia-js-candidate.tgz: vendor the mozia-js sdk-checks artifact first"; exit 1; }
(cd "$here" && sha256sum -c mozia-js-candidate.tgz.sha256)
npm_config_legacy_peer_deps=false npm install --no-save --no-audit --no-fund "$tgz"
node --input-type=module -e "
const m = await import('@mozia/js');
if (typeof m.isReadable !== 'function') {
  console.error('the installed @mozia/js is not the 0.4.0 candidate (no isReadable export)');
  process.exit(1);
}
console.log('@mozia/js candidate installed; exports: ' + Object.keys(m).sort().join(', '));
"
cat "$here/SOURCE.txt"
