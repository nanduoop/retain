#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
root="$PWD"
sdk="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}}"
tools="${RETAIN_BUILD_TOOLS:-$sdk/build-tools/34.0.0}"
platform="${RETAIN_ANDROID_JAR:-}"
if [[ -z "$platform" ]]; then
  for level in 36 35 34 33 30 23; do
    if [[ -f "$sdk/platforms/android-$level/android.jar" ]]; then
      platform="$sdk/platforms/android-$level/android.jar"
      break
    fi
  done
fi
[[ -n "$platform" && -f "$platform" && -x "$tools/aapt2" ]] || {
  echo "Set ANDROID_SDK_ROOT to an SDK with Android platform and build-tools 34.0.0." >&2
  exit 1
}
mkdir -p .build dist
work="$(mktemp -d "$root/.build/package.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/assets/core" "$work/classes" "$work/dex"
cp src/assets/* "$work/assets/"
for file in ai.js context.js feed-verification.js learning-feed.js motion-lib.js recap-worker.js; do
  cp "../retain/$file" "$work/assets/core/$file"
done
"$tools/aapt2" compile --dir src/res -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest src/AndroidManifest.xml -A "$work/assets"   -o "$work/unsigned.apk" "$work/resources.zip"
javac -source 8 -target 8 -classpath "$platform" -d "$work/classes" src/java/app/retain/study/*.java
jar cf "$work/compiled.jar" -C "$work/classes" .
"$tools/d8" --release --min-api 26 --lib "$platform" --output "$work/dex" "$work/compiled.jar"
(cd "$work/dex" && zip -q "$work/unsigned.apk" classes.dex)
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$work/aligned.apk"
key="${RETAIN_ANDROID_KEYSTORE:-$root/.build/retain-development.jks}"
if [[ ! -f "$key" ]]; then
  keytool -genkeypair -keystore "$key" -storetype JKS -storepass android -keypass android \
    -alias retain-dev -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Retain Android Development'
fi
"$tools/apksigner" sign --ks "$key" --ks-key-alias retain-dev --ks-pass pass:android \
  --key-pass pass:android --out dist/Retain-Android.apk "$work/aligned.apk"
"$tools/apksigner" verify --verbose dist/Retain-Android.apk
ls -lh dist/Retain-Android.apk
