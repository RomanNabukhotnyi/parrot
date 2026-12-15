#!/usr/bin/env bash
# Builds the "Parrot Microphone" Core Audio plug-in into driver/build/ParrotMicrophone.driver.
# Set DRIVER_SIGN_IDENTITY to sign with a real identity (defaults to ad-hoc signing).
# Release builds don't need it: electron-builder re-signs both with the Developer ID
# (see mac.binaries in electron-builder.yml).
set -euo pipefail
cd "$(dirname "$0")"

NAME=ParrotMicrophone
VERSION=1.3.0
OUT="build/$NAME.driver"
ARCHS=(-arch arm64 -arch x86_64)
MIN_OS=-mmacosx-version-min=11.0
CXXFLAGS=(-std=c++17 -O2 "${ARCHS[@]}" "$MIN_OS" -fvisibility=hidden
  -Ivendor/libASPL/include -Wall -Wextra -Wno-invalid-offsetof -Wno-unused-parameter)

if [[ "$(uname)" != "Darwin" ]]; then
  echo "The Parrot Microphone driver can only be built on macOS." >&2
  exit 1
fi

rm -rf build
mkdir -p build/obj "$OUT/Contents/MacOS"

echo "Testing loopback buffer..."
# (No sanitizers: the ASan runtime hangs on recent macOS releases.)
clang++ -std=c++17 -O1 -Wall -Wextra test/LoopbackBufferTest.cpp -o build/loopback-test
./build/loopback-test

echo "Compiling..."
export CXXFLAGS_STR="${CXXFLAGS[*]}"
ls src/*.cpp vendor/libASPL/src/*.cpp |
  xargs -P "$(sysctl -n hw.ncpu)" -I{} sh -c \
    'clang++ $CXXFLAGS_STR -c "$1" -o "build/obj/$(basename "$1" .cpp).o"' _ {}

echo "Linking..."
clang++ "${ARCHS[@]}" "$MIN_OS" -bundle build/obj/*.o \
  -framework CoreFoundation -framework CoreAudio \
  -o "$OUT/Contents/MacOS/$NAME"
sed "s/@VERSION@/$VERSION/g" Info.plist.in > "$OUT/Contents/Info.plist"
plutil -lint "$OUT/Contents/Info.plist" >/dev/null

# A real identity gets what notarization requires: hardened runtime and a secure timestamp.
SIGN_ARGS=(--force --sign "${DRIVER_SIGN_IDENTITY:--}")
[[ -n "${DRIVER_SIGN_IDENTITY:-}" ]] && SIGN_ARGS+=(--options runtime --timestamp)

codesign "${SIGN_ARGS[@]}" "$OUT"
echo "Built $OUT ($VERSION)"

echo "Building parrot-audio helper..."
clang -O2 "${ARCHS[@]}" "$MIN_OS" -Wall -Wextra tools/parrot-audio.c \
  -framework CoreAudio -framework CoreFoundation -o build/parrot-audio
codesign "${SIGN_ARGS[@]}" build/parrot-audio
echo "Built build/parrot-audio"
