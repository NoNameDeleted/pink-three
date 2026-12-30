#!/usr/bin/env bash
# Build pink-three (optional) and publish build/web-mobile to Yandex Object
# Storage bucket pink-tree using the aws CLI.
set -euo pipefail

HERE="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
BUCKET="${BUCKET:-pink-tree}"
PLATFORM="${PLATFORM:-web-mobile}"
BUILD_DIR="${BUILD_DIR:-$HERE/build/$PLATFORM}"
SITE_URL="${SITE_URL:-https://pink-tree.website.yandexcloud.net/}"
S3_ENDPOINT="${S3_ENDPOINT:-https://storage.yandexcloud.net}"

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

if ! command -v aws >/dev/null 2>&1; then
  echo "aws CLI not found in PATH" >&2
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
  aws --endpoint-url "$S3_ENDPOINT" s3 cp "$BUILD_DIR" "s3://$BUCKET" --recursive \
    --cache-control no-cache --dryrun
else
  aws --endpoint-url "$S3_ENDPOINT" s3 cp "$BUILD_DIR" "s3://$BUCKET" --recursive \
    --cache-control no-cache --only-show-errors
fi

echo "==> Pre-compressing text assets (storage gzips at level 1 only)"
python3 - "$BUILD_DIR" "$BUCKET" "$S3_ENDPOINT" "$DRY_RUN" <<'PY'
import gzip
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

build_dir, bucket, endpoint, dry_run = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"

# Text assets get re-uploaded already gzipped at level 9 with an explicit
# Content-Encoding header: the bucket's own gzip is level 1 (max speed) and
# leaves ~15% on cc.js and the JSON bundles. Keys stay the same.
TEXT = {
    ".js": "application/javascript",
    ".json": "application/json",
    ".css": "text/css",
    ".html": "text/html",
    ".ttf": "font/ttf",
    ".svg": "image/svg+xml",
    ".txt": "text/plain",
    ".xml": "application/xml",
}

stage = os.path.join(build_dir, "..", ".gzip-stage")
shutil.rmtree(stage, ignore_errors=True)
jobs = []
for root, _, files in os.walk(build_dir):
    for name in files:
        ext = os.path.splitext(name)[1].lower()
        if ext not in TEXT:
            continue
        src = os.path.join(root, name)
        with open(src, "rb") as fh:
            data = fh.read()
        comp = gzip.compress(data, 9)
        if len(comp) >= len(data):
            continue
        rel = os.path.relpath(src, build_dir).replace(os.sep, "/")
        out = os.path.join(stage, rel)
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with open(out, "wb") as fh:
            fh.write(comp)
        jobs.append((out, rel, TEXT[ext], len(data), len(comp)))

raw_total = sum(j[3] for j in jobs)
gz_total = sum(j[4] for j in jobs)
if dry_run:
    print(f"would re-upload {len(jobs)} gzipped file(s): {raw_total / 1024:.1f} KB -> {gz_total / 1024:.1f} KB")
    raise SystemExit(0)

def upload(job):
    out, rel, ctype, _raw, _comp = job
    res = subprocess.run([
        "aws", "--endpoint-url", endpoint, "s3", "cp", out, f"s3://{bucket}/{rel}",
        "--content-encoding", "gzip", "--content-type", ctype,
        "--cache-control", "no-cache", "--only-show-errors",
    ], capture_output=True, text=True)
    return rel, res

failed = []
with ThreadPoolExecutor(max_workers=8) as pool:
    for rel, res in pool.map(upload, jobs):
        if res.returncode != 0:
            failed.append((rel, res.stderr.strip()))

shutil.rmtree(stage, ignore_errors=True)
if failed:
    for rel, err in failed:
        print(f"failed to upload {rel}: {err}", file=sys.stderr)
    raise SystemExit(1)

print(f"Re-uploaded {len(jobs)} gzipped file(s): {raw_total / 1024:.1f} KB -> {gz_total / 1024:.1f} KB")
PY

echo "==> Removing stale objects"
python3 - "$BUILD_DIR" "$BUCKET" "$S3_ENDPOINT" "$DRY_RUN" <<'PY'
import json
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

build_dir, bucket, endpoint, dry_run = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"

local = set()
for root, _, files in os.walk(build_dir):
    for name in files:
        local.add(os.path.relpath(os.path.join(root, name), build_dir).replace(os.sep, "/"))

remote = []
token = None
while True:
    cmd = [
        "aws", "--endpoint-url", endpoint, "s3api", "list-objects-v2",
        "--bucket", bucket, "--output", "json",
    ]
    if token:
        cmd += ["--continuation-token", token]
    out = subprocess.run(cmd, check=True, capture_output=True, text=True).stdout
    data = json.loads(out)
    remote.extend(item["Key"] for item in data.get("Contents", []))
    if not data.get("IsTruncated"):
        break
    token = data.get("NextContinuationToken")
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
        ["aws", "--endpoint-url", endpoint, "s3", "rm", f"s3://{bucket}/{key}", "--quiet"],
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
