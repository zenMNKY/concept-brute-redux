# libmypaint integration plan

Status: **source vendored; WASM wiring started.**
Version note: v1.6.1 (the last stable of the MyPaint 2.x series) already
contains the pigment system — the `paint_mode` brush setting, the
`BlendMode_*_Paint` spectral dab blending in `brushmodes.c`, and the
Surface2 `draw_dab_pigment`/`get_color_pigment` callbacks — so the
2.0.0 beta line is not required for real pigment mixing. The betas add
extra settings/inputs (gridmap, viewzoom, posterize controls) on top.
The app currently maps `.myb` settings onto its own stamp engine in
`src/myPaintBrushes.js` (parser + approximate parameter mapping), and
CI builds the real libmypaint to WASM (`scripts/build-libmypaint-wasm.sh`,
tolerant step) for the exact-match stroke path. `.myb` files are JSON
in MyPaint 2.x (version 3, `settings->{base_value,inputs}`); the JS
parser handles both JSON and legacy text formats.

## Vendored version

- `third_party/libmypaint/` — libmypaint **v1.6.1** (latest stable;
  the 2.0.0 tags are pre-releases), ISC licence (see `COPYING` there).
- Do not edit the vendored tree; replace it wholesale to upgrade.
- Per `agents.md`, nothing is compiled locally. If/when wired, the
  WASM build happens in GitHub Actions only.

## Exact-match route (recommended if exact MyPaint dabs are required)

1. **CI build step (Emscripten)**, before `npm run build`: compile the
   libmypaint core C sources available here (`mypaint-brush.c`,
   `mypaint-mapping.c`, `mypaint-brush-settings.c`, `mypaint-surface.c`,
   `mypaint-rectangle.c`, `mypaint-matrix.c`, `helpers.c`, `rng-double.c`,
   `brushsettings.json` is already code-generated into
   `mypaint-brush-settings.c`) plus a small glue C file into
   `dist/libmypaint.js` + `.wasm`, loaded lazily with
   `createMyPaintModule()` only when a MyPaint brush is active.
2. **Surface glue**: implement the `MyPaintSurface` callbacks
   (`draw_dab`, `get_color`, `get_alpha`, `begin_atomic`/`end_atomic`)
   writing dabs into a WASM-owned RGBA tile buffer; JS copies the
   touched ROI into the affected chunk canvas (same pattern as the
   existing Rust WASM bridges), so GPU texture upload/dirty tracking
   stays unchanged. Normal-blend compositing in the callback matches
   MyPaint's default surface behaviour for enabled settings.
3. **Stroke feed**: for MyPaint-tab brushes, pointer events feed
   `mypaint_brush_stroke_to()` (x, y, pressure, tilt) instead of the
   stamp stamp-along-path engine; `mypaint_brush_new_stroke()` on
   pointer-down, settings applied via `mypaint_brush_set_base_value()`
   from the full setting list in `brushsettings.json` (the JS settings
   popup would then expose all of them, including curves via
   `mypaint_mapping_new_from_brush`).
4. **Fallback**: if the WASM module fails to load on a device, keep the
   current JS mapping path (`src/myPaintBrushes.js`) so MyPaint brushes
   still paint.

## Caveats

- First CI integration attempt will likely need fixes (Emscripten SDK
  setup, exact core source subset/flags) since local compilation is
  prohibited by `agents.md`; budget a few CI iterations.
- Exact dab *rendering* still depends on the surface blend implemented
  in the glue (normal blend first; pigment/colour modes need the
  `draw_dab_pigment` surface-2 path).
- Alternative without any native code: port `mypaint-brush.c` dynamics
  to JS. More upfront JS work, no build risk, near-exact dynamics but
  not bit-identical dabs.
