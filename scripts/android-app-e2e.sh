#!/usr/bin/env bash
# A real React Native 0.77.3 Android app that uses @mozia/react-native, built as a release APK
# (Hermes, the JS bundle compiled to bytecode and embedded) and run on an emulator against a
# disposable Mozia Core.
#
#   scripts/android-app-e2e.sh build <mozia-react-native.tgz> <mozia-js.tgz|-> <work-dir>
#   scripts/android-app-e2e.sh run   <work-dir> <out-dir>
#
# build: fixtures/android-app (App.js, the in-app test) plus the android/ project of the
#   official React Native 0.77.3 template (@react-native-community/template@0.77.3 from npm),
#   with the packed package (@mozia/js from the registry, or a packed one if given) installed under
#   strict peers. Template defaults are kept (New Architecture, Hermes); only the app id and
#   name, the ABI list (x86_64, the emulator's) and cleartext HTTP to the emulator's localhost
#   in the release build are changed. `./gradlew assembleRelease`, then the APK is checked to
#   carry Hermes bytecode, not JavaScript source.
# run: needs a booted emulator (adb), and MOZIA_CORE_URL, MOZIA_REVERB_KEY, MOZIA_REVERB_PORT for
#   a DISPOSABLE Core on this host. Installs the APK, forwards Core, Reverb and the harness
#   into the emulator with `adb reverse`, starts fixtures/android-app/harness.mjs, launches
#   the app, and waits for its report. Writes <out-dir>/results.json (machine-readable),
#   harness.log and logcat files. Exits non-zero unless every required step passed.
set -euo pipefail
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
abs() { (cd "$(dirname "$1")" && echo "$(pwd)/$(basename "$1")"); }
here=$(cd "$(dirname "$0")/.." && pwd)
APP_ID=dev.mozia.rne2e
TEMPLATE=@react-native-community/template@0.77.3

build() {
  local rn_tgz js_tgz work
  rn_tgz=$(abs "${1:?mozia-react-native tarball}")
  js_tgz=${2:?mozia-js tarball or -}
  [ "$js_tgz" = - ] && js_tgz= || js_tgz=$(abs "$js_tgz")
  work=${3:?work dir}
  mkdir -p "$work"
  work=$(cd "$work" && pwd)
  cp -R "$here/fixtures/android-app/." "$work/"

  # The android/ project of the official template, exactly as `react-native init` would copy it.
  local tpl
  tpl=$(mktemp -d)
  (cd "$tpl" && npm pack "$TEMPLATE" --silent > /dev/null && tar -xzf ./*.tgz)
  cp -R "$tpl/package/template/android" "$work/android"
  rm -rf "$tpl"
  cd "$work/android"
  sed -i.bak "s/rootProject.name = 'HelloWorld'/rootProject.name = 'MoziaE2E'/" settings.gradle
  sed -i.bak "s/applicationId \"com.helloworld\"/applicationId \"$APP_ID\"/" app/build.gradle
  sed -i.bak 's/getMainComponentName(): String = "HelloWorld"/getMainComponentName(): String = "MoziaE2E"/' \
    app/src/main/java/com/helloworld/MainActivity.kt
  sed -i.bak 's/>HelloWorld</>Mozia E2E</' app/src/main/res/values/strings.xml
  sed -i.bak 's/^reactNativeArchitectures=.*/reactNativeArchitectures=x86_64/' gradle.properties
  find . -name '*.bak' -delete
  grep -qx 'hermesEnabled=true' gradle.properties || { echo "the template no longer enables Hermes"; exit 1; }
  grep -q "applicationId \"$APP_ID\"" app/build.gradle || { echo "applicationId not set"; exit 1; }
  grep -q '"MoziaE2E"' app/src/main/java/com/helloworld/MainActivity.kt || { echo "component name not set"; exit 1; }
  # The release build talks plain HTTP to Core on the emulator's localhost (adb reverse); the
  # template allows cleartext only in debug. This copies its debug manifest overlay to release.
  mkdir -p app/src/release
  cp app/src/debug/AndroidManifest.xml app/src/release/AndroidManifest.xml
  echo "android project: template $TEMPLATE; $(grep -E '^(newArchEnabled|hermesEnabled|reactNativeArchitectures)=' gradle.properties | tr '\n' ' ')"

  cd "$work"
  export npm_config_legacy_peer_deps=false
  # shellcheck disable=SC2086
  npm install --no-audit --no-fund $js_tgz "$rn_tgz"
  echo "installed: @mozia/react-native $(node -p 'require("@mozia/react-native/package.json").version'), @mozia/js $(node -p 'require("./node_modules/@mozia/js/package.json").version'), react-native $(node -p 'require("react-native/package.json").version'), netinfo $(node -p 'require("@react-native-community/netinfo/package.json").version'), pusher-js $(node -p 'require("pusher-js/package.json").version')"

  cd android
  ./gradlew --no-daemon --console=plain assembleRelease
  local apk=app/build/outputs/apk/release/app-release.apk
  [ -f "$apk" ] || { echo "no release APK at $apk"; exit 1; }
  cp "$apk" "$work/app-release.apk"
  cd "$work"
  # Hermes bytecode (magic 0x1F1903C103BC1FC6, little-endian), not JavaScript, in the APK.
  unzip -p app-release.apk assets/index.android.bundle > bundle.hbc
  local magic
  magic=$(od -An -tx1 -N8 bundle.hbc | tr -d ' \n')
  [ "$magic" = "c61fbc03c103191f" ] || { echo "assets/index.android.bundle is not Hermes bytecode (magic $magic)"; exit 1; }
  unzip -l app-release.apk > apk-contents.txt
  grep -q 'lib/x86_64/libhermes.so' apk-contents.txt || { echo "the APK has no x86_64 libhermes.so"; exit 1; }
  echo "release APK: $(wc -c < app-release.apk | tr -d ' ') bytes, sha256 $(sha256 app-release.apk | cut -c1-64)"
  echo "embedded bundle: Hermes bytecode, $(wc -c < bundle.hbc | tr -d ' ') bytes, sha256 $(sha256 bundle.hbc | cut -c1-64)"
}

run() {
  local work out core_port harness_pid status=0
  work=$(cd "${1:?work dir}" && pwd)
  out=${2:?out dir}
  mkdir -p "$out"
  out=$(cd "$out" && pwd)
  : "${MOZIA_CORE_URL:?}" "${MOZIA_REVERB_KEY:?}" "${MOZIA_REVERB_PORT:?}"
  core_port=$(node -p "new URL(process.argv[1]).port" "$MOZIA_CORE_URL")

  echo "device: API $(adb shell getprop ro.build.version.sdk | tr -d '\r'), $(adb shell getprop ro.product.cpu.abi | tr -d '\r'), $(adb shell getprop ro.build.fingerprint | tr -d '\r')" | tee "$out/device.txt"
  adb uninstall "$APP_ID" > /dev/null 2>&1 || true
  adb install -r "$work/app-release.apk"
  for p in "$core_port" "$MOZIA_REVERB_PORT" 18150; do adb reverse "tcp:$p" "tcp:$p"; done
  adb reverse --list | tee -a "$out/device.txt"

  node "$work/harness.mjs" "$MOZIA_CORE_URL" "$MOZIA_REVERB_KEY" "$MOZIA_REVERB_PORT" "$out" "${E2E_TIMEOUT:-420}" > "$out/harness.log" 2>&1 &
  harness_pid=$!
  for _ in $(seq 1 60); do
    grep -q 'harness: listening' "$out/harness.log" 2>/dev/null && break
    kill -0 "$harness_pid" 2> /dev/null || break
    sleep 1
  done
  grep -q 'harness: listening' "$out/harness.log" || { cat "$out/harness.log"; echo "the harness did not start"; exit 1; }

  adb logcat -c
  adb shell am start -W -n "$APP_ID/com.helloworld.MainActivity" | tee "$out/am-start.txt"
  wait "$harness_pid" || status=$?
  cat "$out/harness.log"

  adb logcat -d > "$out/logcat-full.txt" 2>&1 || true
  grep -E 'ReactNativeJS|AndroidRuntime|ReactNative' "$out/logcat-full.txt" > "$out/logcat-react-native.txt" || true
  echo "app pid: $(adb shell pidof "$APP_ID" | tr -d '\r' || true)" | tee -a "$out/device.txt"
  # The app's own record of the run, independent of the harness.
  local in_logcat
  in_logcat=$(grep -c 'MOZIA_E2E_STEP' "$out/logcat-react-native.txt" || true)
  echo "logcat: $in_logcat MOZIA_E2E_STEP lines; $(grep -o 'MOZIA_E2E_DONE .*' "$out/logcat-react-native.txt" | tail -1 || echo 'no MOZIA_E2E_DONE line')"
  grep -q 'MOZIA_E2E_DONE' "$out/logcat-react-native.txt" || { echo "the app never logged MOZIA_E2E_DONE"; status=1; }
  adb shell screencap -p /sdcard/e2e.png > /dev/null 2>&1 && adb pull /sdcard/e2e.png "$out/screen.png" > /dev/null 2>&1 || true
  return "$status"
}

cmd=${1:?build or run}
shift
case "$cmd" in
  build) build "$@" ;;
  run) run "$@" ;;
  *) echo "unknown command $cmd" >&2; exit 2 ;;
esac
