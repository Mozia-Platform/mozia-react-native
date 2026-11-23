#!/usr/bin/env bash
# Installs this package's dependencies against a LOCALLY PACKED @mozia/js tarball, for use
# until @mozia/js 0.3.0 is published to npm.
#
#   scripts/use-local-mozia-js.sh <path/to/mozia-js-0.3.0.tgz>
#
# `npm install --no-save` puts the tarball in node_modules and resolves everything else from
# the registry under strict peer resolution. It changes neither package.json (which keeps
# declaring "@mozia/js": "^0.3.0") nor package-lock.json, so nothing committed ever points at
# a file: path. Once 0.3.0 is on npm, regenerate the lockfile and use `npm ci` instead.
set -euo pipefail
# sha256sum on Linux, shasum on macOS.
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
tarball=$(cd "$(dirname "${1:?path to mozia-js-0.3.0.tgz}")" && pwd)/$(basename "$1")
cd "$(dirname "$0")/.."

version=$(tar -xzOf "$tarball" package/package.json | node -p 'const p=JSON.parse(require("fs").readFileSync(0,"utf8")); p.name+"@"+p.version')
case "$version" in
  @mozia/js@0.3.*) ;;
  *) echo "expected an @mozia/js 0.3.x tarball, got $version" >&2; exit 1 ;;
esac

before=$(sha256 package.json package-lock.json)
npm_config_legacy_peer_deps=false npm install --no-save --no-audit --no-fund "$tarball"
after=$(sha256 package.json package-lock.json)
[ "$before" = "$after" ] || { echo "package.json or package-lock.json changed; refusing" >&2; exit 1; }

installed=$(node -p 'require("./node_modules/@mozia/js/package.json").version')
echo "installed @mozia/js $installed from $tarball (sha256 $(sha256 "$tarball" | cut -c1-64)); package.json and lockfile unchanged"
