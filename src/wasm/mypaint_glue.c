/*
 * Emscripten glue for libmypaint (vendored in third_party/libmypaint).
 *
 * Exposes a minimal recording-surface bridge: stroke_to drives the real
 * libmypaint brush dynamics (including Surface2 pigment dabs) and every
 * dab is appended to a flat float buffer the JS side reads via
 * brute_dabs()/brute_dab_count(). Dab layout (13 floats):
 *   x, y, radius, opaque, hardness, color_r, color_g, color_b,
 *   angle, aspect_ratio, eraser_target_alpha (1=paint, 0=erase), paint (spectral factor),
 *   flags (lock_alpha + colorize)
 *
 * Built only in CI (see scripts/build-libmypaint-wasm.sh); the app
 * falls back to the JS mapping in src/myPaintBrushes.js when the WASM
 * module is unavailable.
 */

#include <stdlib.h>
#include <string.h>

#include <emscripten/emscripten.h>

#include "mypaint-brush.h"
#include "mypaint-surface.h"
#include "mypaint-brush-settings.h"

#define BRUTE_MAX_DABS 16384
#define BRUTE_DAB_FLOATS 13

static float dab_buffer[BRUTE_MAX_DABS * BRUTE_DAB_FLOATS];
static int dab_count = 0;
static float last_r = 0.0f, last_g = 0.0f, last_b = 0.0f, last_a = 0.0f;
static MyPaintSurface2 surface2;
static int surface_ready = 0;

/* lock_alpha in [0, 1] plus colorize as an even integer step. */
static float
pack_flags(float lock_alpha, float colorize)
{
    float lock = lock_alpha < 0.0f ? 0.0f : lock_alpha > 1.0f ? 1.0f : lock_alpha;
    float col = colorize < 0.0f ? 0.0f : colorize > 1.0f ? 1.0f : colorize;
    return 2.0f * (float)(int)(col * 255.0f + 0.5f) + lock;
}

static int
record_dab(float x, float y, float radius,
           float r, float g, float b,
           float opaque, float hardness, float alpha_eraser,
           float aspect_ratio, float angle, float paint, float flags)
{
    if (dab_count < BRUTE_MAX_DABS) {
        float *d = &dab_buffer[dab_count * BRUTE_DAB_FLOATS];
        d[0] = x;  d[1] = y;  d[2] = radius; d[3] = opaque;
        d[4] = hardness; d[5] = r; d[6] = g; d[7] = b;
        d[8] = angle; d[9] = aspect_ratio; d[10] = alpha_eraser; d[11] = paint; d[12] = flags;
        dab_count++;
    }
    last_r = r; last_g = g; last_b = b; last_a = opaque;
    return 0;
}

static int
draw_dab_cb(MyPaintSurface *self,
            float x, float y, float radius,
            float color_r, float color_g, float color_b,
            float opaque, float hardness, float alpha_eraser,
            float aspect_ratio, float angle,
            float lock_alpha, float colorize)
{
    (void)self;
    return record_dab(x, y, radius, color_r, color_g, color_b,
                      opaque, hardness, alpha_eraser, aspect_ratio, angle, 0.0f,
                      pack_flags(lock_alpha, colorize));
}

static int
draw_dab_pigment_cb(MyPaintSurface2 *self,
                    float x, float y, float radius,
                    float color_r, float color_g, float color_b,
                    float opaque, float hardness, float alpha_eraser,
                    float aspect_ratio, float angle,
                    float lock_alpha, float colorize,
                    float posterize, float posterize_num, float paint)
{
    (void)self;
    (void)posterize; (void)posterize_num;
    return record_dab(x, y, radius, color_r, color_g, color_b,
                      opaque, hardness, alpha_eraser, aspect_ratio, angle, paint,
                      pack_flags(lock_alpha, colorize));
}

// JS sampler registered by the app: __bruteSampleColor(x, y, radius)
// returns [linear_r, linear_g, linear_b, alpha] (straight, linear sRGB)
// averaged over the dab disc on the actual chunk canvas. This is what
// makes libmypaint smudge pick up real canvas colour.
EM_JS(void, brute_js_get_color, (float x, float y, float radius,
                                 float *r, float *g, float *b, float *a), {
    let c = null;
    try {
        const fn = globalThis.__bruteSampleColor;
        if (fn) c = fn(x, y, radius);
    } catch (e) { c = null; }
    if (c) {
        HEAPF32[r >> 2] = c[0];
        HEAPF32[g >> 2] = c[1];
        HEAPF32[b >> 2] = c[2];
        HEAPF32[a >> 2] = c[3];
    } else {
        // No sample: transparent black (C statics like last_r are NOT in
        // JS scope here; referencing them throws and aborts the stroke).
        HEAPF32[r >> 2] = 0;
        HEAPF32[g >> 2] = 0;
        HEAPF32[b >> 2] = 0;
        HEAPF32[a >> 2] = 0;
    }
});

static void
get_color_cb(MyPaintSurface *self, float x, float y, float radius,
             float *color_r, float *color_g, float *color_b, float *color_a)
{
    (void)self;
    brute_js_get_color(x, y, radius, color_r, color_g, color_b, color_a);
}

static void
get_color_pigment_cb(MyPaintSurface2 *self, float x, float y, float radius,
                     float *color_r, float *color_g, float *color_b,
                     float *color_a, float paint)
{
    (void)self; (void)paint;
    brute_js_get_color(x, y, radius, color_r, color_g, color_b, color_a);
}

static void begin_atomic_cb(MyPaintSurface *self) { (void)self; }
static void end_atomic_cb(MyPaintSurface *self, MyPaintRectangle *roi) { (void)self; (void)roi; }
static void end_atomic_multi_cb(MyPaintSurface2 *self, MyPaintRectangles *roi) { (void)self; (void)roi; }
static void destroy_cb(MyPaintSurface *self) { (void)self; }
static void save_png_cb(MyPaintSurface *self, const char *path, int x, int y, int width, int height)
{
    (void)self; (void)path; (void)x; (void)y; (void)width; (void)height;
}

static void
ensure_surface(void)
{
    if (surface_ready) return;
    memset(&surface2, 0, sizeof(surface2));
    surface2.parent.draw_dab = draw_dab_cb;
    surface2.parent.get_color = get_color_cb;
    surface2.parent.begin_atomic = begin_atomic_cb;
    surface2.parent.end_atomic = end_atomic_cb;
    surface2.parent.destroy = destroy_cb;
    surface2.parent.save_png = save_png_cb;
    surface2.draw_dab_pigment = draw_dab_pigment_cb;
    surface2.get_color_pigment = get_color_pigment_cb;
    surface2.end_atomic_multi = end_atomic_multi_cb;
    surface_ready = 1;
}

EMSCRIPTEN_KEEPALIVE int brute_init(void)
{
    ensure_surface();
    return 1;
}

EMSCRIPTEN_KEEPALIVE void *
brute_brush_new(void)
{
    return (void *)mypaint_brush_new_with_buckets(256);
}

EMSCRIPTEN_KEEPALIVE void
brute_brush_free(void *brush)
{
    if (brush) mypaint_brush_unref((MyPaintBrush *)brush);
}

EMSCRIPTEN_KEEPALIVE int
brute_brush_from_json(void *brush, const char *json)
{
    if (!brush || !json) return 0;
    // A fresh brush has every base value = 0; settings missing from the
    // file (e.g. paint_mode, whose default is 1.0 = spectral pigment
    // mixing on) must keep their defaults, like the MyPaint app does.
    mypaint_brush_from_defaults((MyPaintBrush *)brush);
    return mypaint_brush_from_string((MyPaintBrush *)brush, json) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE void
brute_brush_from_defaults(void *brush)
{
    if (brush) mypaint_brush_from_defaults((MyPaintBrush *)brush);
}

EMSCRIPTEN_KEEPALIVE void
brute_set_base_by_name(void *brush, const char *cname, float value)
{
    if (!brush || !cname) return;
    MyPaintBrushSetting id = mypaint_brush_setting_from_cname(cname);
    if ((int)id >= 0) mypaint_brush_set_base_value((MyPaintBrush *)brush, id, value);
}

EMSCRIPTEN_KEEPALIVE void
brute_new_stroke(void *brush)
{
    if (brush) mypaint_brush_new_stroke((MyPaintBrush *)brush);
}

EMSCRIPTEN_KEEPALIVE int
brute_stroke_to_2(void *brush, float x, float y, float pressure,
                  float xtilt, float ytilt, float dtime, float viewzoom)
{
    if (!brush) return 0;
    ensure_surface();
    dab_count = 0;
    mypaint_brush_stroke_to_2_linearsRGB((MyPaintBrush *)brush, &surface2,
                                         x, y, pressure, xtilt, ytilt,
                                         (double)dtime, viewzoom, 0.0f, 0.0f);
    return dab_count;
}

EMSCRIPTEN_KEEPALIVE float *
brute_dabs(void)
{
    return dab_buffer;
}

EMSCRIPTEN_KEEPALIVE int
brute_dab_count(void)
{
    return dab_count;
}
