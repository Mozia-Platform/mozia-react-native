#!/usr/bin/env bash
# Proves that @mozia/react-native bundles with Metro in a fresh React Native app: copies
# fixtures/metro-consumer to a throwaway directory, installs the packed package (and, until
# it is published, a packed @mozia/js) plus React Native 0.77.3 and netinfo, then builds
# release bundles for android and ios with Metro and checks what went into them.
#
#   scripts/metro-bundle-check.sh <mozia-react-native-0.2.0.tgz> [mozia-js-0.3.0.tgz] [work-dir]
#
# This is a JavaScript bundle only: no native build, no device or emulator, no Hermes
# bytecode compilation.
set -euo pipefail
abs() { (cd "$(dirname "$1")" && echo "$(pwd)/$(basename "$1")"); }
rn_tgz=$(abs "${1:?path to mozia-react-native tarball}")
js_tgz=${2:+$(abs "$2")}
here=$(cd "$(dirname "$0")/.." && pwd)
work=${3:-$(mktemp -d)}
mkdir -p "$work"
cp -R "$here/fixtures/metro-consumer/." "$work/"
cd "$work"

export npm_config_legacy_peer_deps=false
# shellcheck disable=SC2086
npm install --no-audit --no-fund $js_tgz "$rn_tgz"
echo "installed: @mozia/react-native $(node -p 'require("@mozia/react-native/package.json").version'), @mozia/js $(node -p 'require("./node_modules/@mozia/js/package.json").version'), react-native $(node -p 'require("react-native/package.json").version'), pusher-js $(node -p 'require("pusher-js/package.json").version')"

mkdir -p out
for platform in android ios; do
  node bundle.js "$platform" "out/index.$platform.bundle"
  f="out/index.$platform.bundle.js"   # Metro's runBuild appends .js to `out`
  size=$(wc -c < "$f" | tr -d ' ')
  echo "$platform bundle: $size bytes, sha256 $(shasum -a 256 "$f" | cut -c1-64)"
  [ "$size" -gt 100000 ] || { echo "$platform bundle is implausibly small"; exit 1; }
  for marker in MoziaMetroConsumer /broadcasting/auth /realtime/subscribe CLIENT_UNSUPPORTED REALTIME_NOT_CONFIGURED; do
    grep -q "$marker" "$f" || { echo "$platform bundle lacks $marker"; exit 1; }
  done
  # pusher-js must come from its React Native build, which is what needs netinfo.
  grep -q "RNCNetInfo\|NetInfo" "$f" || { echo "$platform bundle does not include netinfo (pusher-js React Native build)"; exit 1; }
done
echo "work dir: $work"
