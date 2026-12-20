#!/usr/bin/env bash
# Builds the libmypaint WASM module (dist/libmypaint.js + .wasm) for the
# MyPaint brush engine. CI ONLY (see agents.md: nothing is compiled
# locally). The workflow step wraps this tolerantly: on failure the app
# falls back to the JS MyPaint mapping in src/myPaintBrushes.js.
set -euo pipefail

cd "$(dirname "$0")/.."

# Emscripten must be on PATH (installed by the workflow into /tmp/emsdk).
echo "== stage: locate emscripten =="
if ! command -v emcc >/dev/null 2>&1; then
  for cand in "/tmp/emsdk/emsdk_env.sh" "${EMSDK:-}/emsdk_env.sh"; do
    if [ -f "$cand" ]; then
      echo "sourcing $cand"
      # shellcheck disable=SC1091
      source "$cand" >/dev/null 2>&1 || true
      break
    fi
  done
fi
command -v emcc >/dev/null 2>&1 || { echo "ERROR: emcc not on PATH" >&2; exit 1; }
command -v emcmake >/dev/null 2>&1 || { echo "ERROR: emcmake not on PATH" >&2; exit 1; }
emcc --version | head -1
cmake --version | head -1
echo "== stage: config.h ==" 

mkdir -p build-libmypaint/include dist

# --- 1. Minimal config.h (the autotools-generated one is not vendored) ---
cat > build-libmypaint/include/config.h <<'EOF'
#pragma once
#define MYPAINT_CONFIG_USE_GLIB 0
EOF

echo "== stage: generate settings headers =="
# --- 2. Generate settings headers from brushsettings.json ---
(cd third_party/libmypaint && python3 generate.py mypaint-brush-settings-gen.h brushsettings-gen.h)

echo "== stage: build json-c =="
# --- 3. Build json-c (libmypaint's JSON dependency) with Emscripten ---
# -DCMAKE_POLICY_VERSION_MINIMUM: json-c declares an old cmake_minimum_required
# that CMake 4 (current runners) rejects outright.
emcmake cmake -S third_party/json-c -B build-libmypaint/jsonc-build \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DENABLE_STATIC=ON \
  -DENABLE_HIDDEN_SYMBOLS=OFF \
  -DBUILD_TESTING=OFF \
  -DCMAKE_POLICY_VERSION_MINIMUM=3.5 \
  -DDISABLE_WERROR=ON
cmake --build build-libmypaint/jsonc-build -j2
JSONC_LIB="$(find build-libmypaint/jsonc-build -name 'libjson-c.a' | head -n 1)"
if [ -z "$JSONC_LIB" ]; then
  echo "ERROR: libjson-c.a not found after json-c build" >&2
  exit 1
fi

echo "== stage: compile libmypaint + glue =="
# --- 4. Compile libmypaint core + glue to WASM ---
# Deliberately excludes the tiled-surface/operationqueue/tilemap/symmetry
# files (OpenMP/pthread users we don't need: the glue implements its own
# recording Surface2). brush.c/mapping/surface only need the files below.
emcc -O2 \
  -Ibuild-libmypaint/include \
  -Ithird_party/libmypaint \
  -Ithird_party/json-c \
  -Ibuild-libmypaint/jsonc-build \
  third_party/libmypaint/brushmodes.c \
  third_party/libmypaint/fifo.c \
  third_party/libmypaint/helpers.c \
  third_party/libmypaint/mypaint-mapping.c \
  third_party/libmypaint/mypaint-brush.c \
  third_party/libmypaint/mypaint-brush-settings.c \
  third_party/libmypaint/mypaint-matrix.c \
  third_party/libmypaint/mypaint-rectangle.c \
  third_party/libmypaint/mypaint-surface.c \
  third_party/libmypaint/rng-double.c \
  src/wasm/mypaint_glue.c \
  "$JSONC_LIB" -lm \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createMyPaintModule \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=['_brute_init','_brute_brush_new','_brute_brush_free','_brute_brush_from_json','_brute_brush_from_defaults','_brute_set_base_by_name','_brute_new_stroke','_brute_stroke_to_2','_brute_dabs','_brute_dab_count'] \
  -sEXPORTED_RUNTIME_METHODS=['cwrap','HEAPF32'] \
  -o dist/libmypaint.js

test -f dist/libmypaint.js && test -f dist/libmypaint.wasm
echo "LIBMYPAINT_WASM_OK dist/libmypaint.js + dist/libmypaint.wasm"
ls -la dist/libmypaint*
