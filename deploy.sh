#!/usr/bin/env bash
# Build pink-three (optional) and publish build/web-mobile to Yandex Object
# Storage bucket pink-tree using the yc CLI.
set -euo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BUCKET="${BUCKET:-pink-tree}"
PLATFORM="${PLATFORM:-web-mobile}"
BUILD_DIR="${BUILD_DIR:-$HERE/build/$PLATFORM}"
SITE_URL="${SITE_URL:-https://pink-tree.website.yandexcloud.net/}"

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Options:
  -n, --no-build   Skip the build and upload the existing build/$PLATFORM
      --dry-run    Show what would be uploaded and deleted
  -h, --help       Show this help
EOF
}

BUILD=1
DRY_RUN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    -n|--no-build) BUILD=0 ;;
    --dry-run) DRY_RUN=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "deploy.sh: unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

mkdir -p "$HERE/build"
LOG="$HERE/build/deploy.log"
exec > >(tee "$LOG") 2>&1

echo "==> pink-tree deploy: $(date '+%Y-%m-%d %H:%M:%S')"

if ! command -v yc >/dev/null 2>&1; then
  echo "yc CLI not found in PATH" >&2
  exit 1
fi

if (( BUILD )); then
  echo "==> Building $PLATFORM"
  "$HERE/build.sh"
fi

if [[ ! -f "$BUILD_DIR/index.html" ]]; then
  echo "==> No build found at $BUILD_DIR/index.html" >&2
  exit 1
fi

echo "==> Uploading $BUILD_DIR -> s3://$BUCKET/"
if (( DRY_RUN )); then
  yc storage s3 cp "$BUILD_DIR" "s3://$BUCKET" --recursive \
    --cache-control no-cache --dryrun
else
  yc storage s3 cp "$BUILD_DIR" "s3://$BUCKET" --recursive \
    --cache-control no-cache --only-show-errors
fi

echo "==> Removing stale objects"
python3 - "$BUILD_DIR" "$BUCKET" "$DRY_RUN" <<'PY'
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

build_dir, bucket, dry_run = sys.argv[1], sys.argv[2], sys.argv[3] == "1"

local = set()
for root, _, files in os.walk(build_dir):
    for name in files:
        local.add(os.path.relpath(os.path.join(root, name), build_dir).replace(os.sep, "/"))

remote = []
token = None
while True:
    cmd = ["yc", "storage", "s3api", "list-objects-v2", "--bucket", bucket, "--format", "json"]
    if token:
        cmd += ["--continuation-token", token]
    out = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    data = json.loads(out)
    remote.extend(item["key"] for item in data.get("contents", []))
    if not data.get("is_truncated"):
        break
    token = data.get("next_continuation_token")
    if not token:
        break

stale = sorted(key for key in remote if key not in local)
if not stale:
    print("No stale objects.")
    raise SystemExit(0)

if dry_run:
    for key in stale:
        print(f"would delete: s3://{bucket}/{key}")
    raise SystemExit(0)

def delete(key):
    res = subprocess.run(
        ["yc", "storage", "s3", "rm", f"s3://{bucket}/{key}", "--quiet"],
        capture_output=True, text=True,
    )
    return key, res

failed = []
with ThreadPoolExecutor(max_workers=8) as pool:
    for key, res in pool.map(delete, stale):
        if res.returncode != 0:
            failed.append((key, res.stderr.strip()))

if failed:
    for key, err in failed:
        print(f"failed to delete {key}: {err}", file=sys.stderr)
    raise SystemExit(1)

print(f"Deleted {len(stale)} stale object(s).")
PY

echo "==> Done: $SITE_URL"
