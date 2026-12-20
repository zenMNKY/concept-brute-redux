#!/usr/bin/env bash
# Builds the libmypaint WASM module (dist/libmypaint.js + .wasm) for the
# MyPaint brush engine. CI ONLY (see agents.md: nothing is compiled
# locally). The workflow step wraps this tolerantly: on failure the app
# falls back to the JS MyPaint mapping in src/myPaintBrushes.js.
set -uo pipefail

cd "$(dirname "$0")/.."

mkdir -p build-libmypaint/include dist

# --- 1. Minimal config.h (the autotools-generated one is not vendored) ---
cat > build-libmypaint/include/config.h <<'EOF'
#pragma once
#define MYPAINT_CONFIG_USE_GLIB 0
EOF

# --- 2. Generate settings headers from brushsettings.json ---
(cd third_party/libmypaint && python3 generate.py mypaint-brush-settings-gen.h brushsettings-gen.h)

# --- 3. Build json-c (libmypaint's JSON dependency) with Emscripten ---
emcmake cmake -S third_party/json-c -B build-libmypaint/jsonc-build \
  -DCMAKE_BUILD_TYPE=Release \
  -DBUILD_SHARED_LIBS=OFF \
  -DENABLE_STATIC=ON \
  -DENABLE_HIDDEN_SYMBOLS=OFF \
  -DDISABLE_WERROR=ON
cmake --build build-libmypaint/jsonc-build -j2
JSONC_LIB="$(find build-libmypaint/jsonc-build -name 'libjson-c.a' | head -n 1)"
if [ -z "$JSONC_LIB" ]; then
  echo "libjson-c.a not found after json-c build" >&2
  exit 1
fi

# --- 4. Compile libmypaint core + glue to WASM ---
# Core source list mirrors LIBMYPAINT_SOURCES in third_party/libmypaint/Makefile.am
emcc -O2 \
  -Ibuild-libmypaint/include \
  -Ithird_party/libmypaint \
  -Ithird_party/json-c \
  -Ibuild-libmypaint/jsonc-build \
  third_party/libmypaint/brushmodes.c \
  third_party/libmypaint/fifo.c \
  third_party/libmypaint/helpers.c \
  third_party/libmypaint/mypaint-mapping.c \
  third_party/libmypaint/mypaint.c \
  third_party/libmypaint/mypaint-brush.c \
  third_party/libmypaint/mypaint-brush-settings.c \
  third_party/libmypaint/mypaint-fixed-tiled-surface.c \
  third_party/libmypaint/mypaint-matrix.c \
  third_party/libmypaint/mypaint-symmetry.c \
  third_party/libmypaint/mypaint-rectangle.c \
  third_party/libmypaint/mypaint-surface.c \
  third_party/libmypaint/mypaint-tiled-surface.c \
  third_party/libmypaint/operationqueue.c \
  third_party/libmypaint/rng-double.c \
  third_party/libmypaint/tilemap.c \
  src/wasm/mypaint_glue.c \
  "$JSONC_LIB" -lm \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createMyPaintModule \
  -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=['_brute_init','_brute_brush_new','_brute_brush_free','_brute_brush_from_json','_brute_brush_from_defaults','_brute_set_base_by_name','_brute_new_stroke','_brute_stroke_to_2','_brute_dabs','_brute_dab_count'] \
  -sEXPORTED_RUNTIME_METHODS=['cwrap','HEAPF32'] \
  -o dist/libmypaint.js

echo "libmypaint WASM built: dist/libmypaint.js + dist/libmypaint.wasm"
