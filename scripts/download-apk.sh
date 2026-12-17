#!/usr/bin/env bash
# Downloads the latest successful CI build's APK artifact to this phone's
# Download folder: /storage/emulated/0/Download/
# Usage: scripts/download-apk.sh [run-id]
set -euo pipefail

DEST_DIR="${BRUTE_APK_DIR:-/storage/emulated/0/Download}"
REPO="zenMNKY/concept-brute-redux"
API="https://api.github.com/repos/$REPO"

TOKEN="${GH_TOKEN:-}"
if [ -z "$TOKEN" ] && [ -f "$HOME/.git-credentials" ]; then
  TOKEN="$(sed -E 's#^https?://[^:]+:([^@]+)@.*#\1#' "$HOME/.git-credentials" | head -1)"
fi
if [ -z "$TOKEN" ]; then
  echo "No GitHub token found (set GH_TOKEN or ~/.git-credentials)" >&2
  exit 1
fi

H=(-H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" -H "User-Agent: brute-downloader")

RUN_ID="${1:-}"
if [ -z "$RUN_ID" ]; then
  RUN_ID="$(curl -s "${H[@]}" "$API/actions/runs?status=success&per_page=1" \
    | python3 -c "import sys,json; print(json.load(sys.stdin)['workflow_runs'][0]['id'])")"
fi

ART_ID="$(curl -s "${H[@]}" "$API/actions/runs/$RUN_ID/artifacts" \
  | python3 -c "import sys,json; d=json.load(sys.stdin); a=[x for x in d['artifacts'] if x['name'].startswith('concept-brute-apk')][0]; print(a['id'])")"

mkdir -p "$DEST_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -sL "${H[@]}" "$API/actions/artifacts/$ART_ID/zip" -o "$TMP/artifact.zip"
unzip -o -q "$TMP/artifact.zip" -d "$TMP/out"
APK="$(find "$TMP/out" -name '*.apk' | head -n 1)"
if [ -z "$APK" ]; then
  echo "No .apk found in artifact $ART_ID of run $RUN_ID" >&2
  exit 1
fi
OUT="$DEST_DIR/Brute-run${RUN_ID}-arm64-v8a.apk"
cp "$APK" "$OUT"
cp "$APK" "$DEST_DIR/Brute-latest-arm64-v8a.apk"
echo "Downloaded run $RUN_ID artifact $ART_ID"
echo "Saved: $OUT ($(du -h "$OUT" | cut -f1))"
echo "Latest: $DEST_DIR/Brute-latest-arm64-v8a.apk"
