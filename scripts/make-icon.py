#!/usr/bin/env python3
"""Generate Brute launcher icons from android-assets/icon-source.png.

The print is extracted from the blue background by colour-distance keying.
Strokes are kept only if they belong to the print cluster (connected
components near the main whorl), so stray marks - e.g. the white corners
outside the rounded square in icon2.png and its small sparkle - are dropped.

Scaling (unchanged): legacy icons keep the print within ~52% of the frame;
adaptive foregrounds keep it inside the 66dp-safe zone (~39% of canvas).
"""
import os
from collections import deque
from PIL import Image

ROOT = os.path.join(os.path.dirname(__file__), '..')
SRC = os.path.join(ROOT, 'android-assets', 'icon-source.png')
OUT = os.path.join(ROOT, 'android-assets', 'mipmap')


def load_print():
    im = Image.open(SRC).convert('RGB')
    w, h = im.size
    bg = im.getpixel((w // 2, min(10, h - 1)))
    # If the top-centre sample is not the blue field (e.g. a white corner),
    # fall back to a point on the left edge middle.
    if abs(bg[0] - 255) + abs(bg[1] - 255) + abs(bg[2] - 255) < 60:
        bg = im.getpixel((10, h // 2))
    px = im.load()

    def is_print(x, y):
        r, g, b = px[x, y]
        return abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) > 90

    # --- downscaled mask + connected components ---
    DS = 256
    small_w, small_h = DS, DS
    mask = [[False] * small_w for _ in range(small_h)]
    for sy in range(small_h):
        y0 = int(sy * h / small_h)
        for sx in range(small_w):
            x0 = int(sx * w / small_w)
            if is_print(x0, y0):
                mask[sy][sx] = True

    visited = [[False] * small_w for _ in range(small_h)]
    comps = []  # (minx, miny, maxx, maxy, cells)
    for sy in range(small_h):
        for sx in range(small_w):
            if not mask[sy][sx] or visited[sy][sx]:
                continue
            q = deque([(sx, sy)])
            visited[sy][sx] = True
            minx = maxx = sx
            miny = maxy = sy
            cells = []
            while q:
                cx, cy = q.popleft()
                cells.append((cx, cy))
                ifcx = minx = min(minx, cx); maxx = max(maxx, cx)
                miny = min(miny, cy); maxy = max(maxy, cy)
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = cx + dx, cy + dy
                    if 0 <= nx < small_w and 0 <= ny < small_h and mask[ny][nx] and not visited[ny][nx]:
                        visited[ny][nx] = True
                        q.append((nx, ny))
            comps.append({'bbox': (minx, miny, maxx, maxy), 'cells': cells})

    if not comps:
        raise SystemExit('no print pixels found')

    # seed = largest component; grow by proximity (bbox gap <= 8 cells)
    comps.sort(key=lambda c: -len(c['cells']))
    kept = [comps[0]]
    kept_set = {id(comps[0])}
    changed = True
    while changed:
        changed = False
        for c in comps:
            if id(c) in kept_set:
                continue
            x0, y0, x1, y1 = c['bbox']
            for k in kept:
                kx0, ky0, kx1, ky1 = k['bbox']
                gx = max(kx0 - x1, x0 - kx1, 0)
                gy = max(ky0 - y1, y0 - ky1, 0)
                if max(gx, gy) <= 8:
                    kept.append(c)
                    kept_set.add(id(c))
                    changed = True
                    break

    keep_small = [[False] * small_w for _ in range(small_h)]
    for c in kept:
        for (x, y) in c['cells']:
            keep_small[y][x] = True

    def kept_at(x, y):
        sx = min(small_w - 1, int(x * small_w / w))
        sy = min(small_h - 1, int(y * small_h / h))
        return keep_small[sy][sx]

    # --- full-res bbox of kept print ---
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            if is_print(x, y) and kept_at(x, y):
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
    print(f"print bbox: x {minx}..{maxx}, y {miny}..{maxy} of {w}x{h}, bg={bg}")

    m = 6
    minx, miny = max(0, minx - m), max(0, miny - m)
    maxx, maxy = min(w - 1, maxx + m), min(h - 1, maxy + m)
    crop = im.crop((minx, miny, maxx + 1, maxy + 1)).convert('RGBA')
    cp = crop.load()
    cw, ch = crop.size
    for y in range(ch):
        for x in range(cw):
            gx, gy = minx + x, miny + y
            r, g, b, _ = cp[gx - minx, gy - miny] if False else cp[x, y]
            dist = abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2])
            a = max(0, min(255, int(dist * 1.6)))
            if not kept_at(gx, gy):
                a = 0
            cp[x, y] = (r, g, b, a)
    return crop


def compose(print_img, size, fit_frac, with_bg, bg):
    canvas = Image.new('RGBA', (size, size), bg + (255,) if with_bg else (0, 0, 0, 0))
    pw, ph = print_img.size
    scale = min(size * fit_frac / pw, size * fit_frac / ph)
    nw, nh = max(1, int(pw * scale)), max(1, int(ph * scale))
    resized = print_img.resize((nw, nh), Image.LANCZOS)
    canvas.alpha_composite(resized, ((size - nw) // 2, (size - nh) // 2))
    return canvas.convert('RGBA')


def main():
    src_im = Image.open(SRC).convert('RGB')
    w, h = src_im.size
    bg = src_im.getpixel((w // 2, min(10, h - 1)))
    if abs(bg[0] - 255) + abs(bg[1] - 255) + abs(bg[2] - 255) < 60:
        bg = src_im.getpixel((10, h // 2))
    print_img = load_print()
    os.makedirs(OUT, exist_ok=True)
    root = os.path.join(ROOT, 'android-assets')
    for name, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
        compose(print_img, px, 0.5152, True, bg).save(os.path.join(OUT, f'ic_launcher_{name}.png'))
        compose(print_img, px, 0.5152, True, bg).save(os.path.join(OUT, f'ic_launcher_round_{name}.png'))
        fg = int(px * 108 / 48)
        compose(print_img, fg, 0.3864, False, bg).save(os.path.join(OUT, f'ic_launcher_foreground_{name}.png'))
    compose(print_img, 512, 0.5152, True, bg).save(os.path.join(root, 'icon-512.png'))
    print("icons generated in android-assets/mipmap/")


if __name__ == '__main__':
    main()
