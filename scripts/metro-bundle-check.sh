#!/usr/bin/env bash
# Proves that @mozia/react-native bundles with Metro in a fresh React Native app: copies
# fixtures/metro-consumer to a throwaway directory, installs the packed package (with @mozia/js
# from the registry, or a packed one if given) plus React Native 0.77.3 and netinfo, then builds
# release bundles for android and ios with Metro and checks what went into them.
#
#   scripts/metro-bundle-check.sh <mozia-react-native-0.2.0.tgz> [mozia-js-0.3.0.tgz] [work-dir]
#
# Then, where React Native ships a hermesc for this OS (linux64, osx), each bundle is compiled
# to Hermes bytecode the way a release build does (-O): evidence that the bundle is JavaScript
# Hermes accepts. REQUIRE_HERMES=1 makes a missing hermesc a failure.
#
# Last, rn-globals-check.js runs the SDK's query building against React Native's own
# URLSearchParams (a partial class whose set() throws), compiled from this app's react-native.
#
# Not covered: a native build, a device or emulator, or running the bytecode.
set -euo pipefail
# sha256sum on Linux, shasum on macOS.
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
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
  echo "$platform bundle: $size bytes, sha256 $(sha256 "$f" | cut -c1-64)"
  [ "$size" -gt 100000 ] || { echo "$platform bundle is implausibly small"; exit 1; }
  for marker in MoziaMetroConsumer /broadcasting/auth /realtime/subscribe CLIENT_UNSUPPORTED REALTIME_NOT_CONFIGURED; do
    grep -q "$marker" "$f" || { echo "$platform bundle lacks $marker"; exit 1; }
  done
  # pusher-js must come from its React Native build, which is what needs netinfo.
  grep -q "RNCNetInfo\|NetInfo" "$f" || { echo "$platform bundle does not include netinfo (pusher-js React Native build)"; exit 1; }
done
case "$(uname -s)" in
  Linux) hermes_dir=linux64-bin ;;
  Darwin) hermes_dir=osx-bin ;;
  *) hermes_dir= ;;
esac
hermesc="node_modules/react-native/sdks/hermesc/$hermes_dir/hermesc"
if [ -n "$hermes_dir" ] && [ -x "$hermesc" ]; then
  # -version prints several lines; keep them for the record (captured first: no SIGPIPE).
  version=$("$hermesc" -version)
  echo "hermesc ($hermesc):"
  printf '%s\n' "$version" | sed 's/^/  /'
  for platform in android ios; do
    hbc="out/index.$platform.hbc"
    log="out/hermesc-$platform.log"
    "$hermesc" -emit-binary -max-diagnostic-width=80 -O -out "$hbc" "out/index.$platform.bundle.js" 2> "$log" \
      || { cat "$log"; echo "$platform: hermesc failed"; exit 1; }
    # The HBC file magic, 0x1F1903C103BC1FC6, stored little-endian.
    magic=$(od -An -tx1 -N8 "$hbc" | tr -d ' \n')
    [ "$magic" = "c61fbc03c103191f" ] || { echo "$platform: $hbc is not Hermes bytecode (magic $magic)"; exit 1; }
    # Warnings are about undeclared globals (fetch, FormData, WebSocket, ...) that React Native
    # provides at runtime; they are kept in the log, not printed.
    warnings=$(grep -c ': warning:' "$log" || true)
    echo "$platform hermes bytecode: $(wc -c < "$hbc" | tr -d ' ') bytes, sha256 $(sha256 "$hbc" | cut -c1-64); hermesc: 0 errors, $warnings warnings ($log)"
  done
elif [ "${REQUIRE_HERMES:-0}" = 1 ]; then
  echo "hermesc not found at $hermesc"; exit 1
else
  echo "hermesc: none shipped for $(uname -s); bytecode compilation skipped"
fi
# React Native replaces the global URLSearchParams with a partial class; run the SDK's query
# building against that class as installed in this app.
node rn-globals-check.js
echo "work dir: $work"
