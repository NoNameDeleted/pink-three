#!/usr/bin/env bash
# Build the pink-three project headlessly with the Cocos/PinK CLI.
#
# The CLI must run under Electron-as-Node because its native `gl` module is
# built for Electron's ABI. Override the paths below if your layout differs.
set -euo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT="${PROJECT:-$HERE}"
PLATFORM="${PLATFORM:-web-mobile}"
PINK_ROOT="${PINK_ROOT:-/home/vlad/Yandex.Disk/GitHub/pink}"
ELECTRON="${ELECTRON:-$PINK_ROOT/PinK-linux/code}"
CLI_WRAPPER="${CLI_WRAPPER:-$HERE/tools/cocos-electron.js}"
BUILD_CONFIG="${BUILD_CONFIG:-$HERE/build-config.json}"

echo "Project : $PROJECT"
echo "Platform: $PLATFORM"
echo "Electron: $ELECTRON"

# Bake the people sprite sizes used by the initial camera fit (their images
# are loaded after the first frame, see ToyScene.onFirstFrame).
node "$HERE/tools/people-frame-sizes.js" "$PROJECT"

CAT_ARGS=()
if [[ -f "$BUILD_CONFIG" ]]; then
  echo "Config  : $BUILD_CONFIG"
  CAT_ARGS+=(--build-config "$BUILD_CONFIG")
fi

ELECTRON_RUN_AS_NODE=1 "$ELECTRON" "$CLI_WRAPPER" build \
  --project "$PROJECT" --platform "$PLATFORM" "${CAT_ARGS[@]}" "$@"

# Strip the built-in OpenSans fonts that the CLI force-includes via the
# debug-renderer feature; the project uses its own pixel font.
node "$HERE/tools/prune-internal-fonts.js" "$PROJECT/build/$PLATFORM"

# Repack the built texture PNGs (mainly the toys auto-atlas) as lossless WebP:
# Cocos' texture-compress presets only do lossy WebP, which for pixel art is
# either bigger than PNG or visibly artefacted.
PLATFORM="$PLATFORM" node "$HERE/tools/atlas-to-webp.js" "$PROJECT"

# Subset the pixel font to the glyphs the game actually shows (Cyrillic + Latin
# + digits): the shipped TTF carries ~670 glyphs, most of them Latin Extended,
# Greek and math symbols, and the host does not gzip fonts.
PLATFORM="$PLATFORM" python3 "$HERE/tools/subset-font.py" "$PROJECT"

echo
echo "Output: $PROJECT/build/$PLATFORM"
