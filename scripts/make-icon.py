#!/usr/bin/env python3
"""Generate Brute launcher icons from android-assets/icon-source.png.

The white fingerprint print is extracted from the blue background by
colour-distance keying, then scaled so the whole shape fits safely:
legacy icons keep it within ~52% of the frame; adaptive foregrounds
keep it inside the 66dp-safe zone (~39% of the 108dp canvas).
"""
import os
from PIL import Image

SRC = os.path.join(os.path.dirname(__file__), '..', 'android-assets', 'icon-source.png')
OUT = os.path.join(os.path.dirname(__file__), '..', 'android-assets', 'mipmap')
BG = (0, 113, 189)

def load_print():
    im = Image.open(SRC).convert('RGB')
    w, h = im.size
    bg = im.getpixel((2, 2))
    px = im.load()
    # bounding box of print (pixels far from bg colour)
    minx, miny, maxx, maxy = w, h, -1, -1
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if abs(r-bg[0]) + abs(g-bg[1]) + abs(b-bg[2]) > 90:
                if x < minx: minx = x
                if x > maxx: maxx = x
                if y < miny: miny = y
                if y > maxy: maxy = y
    print(f"print bbox: x {minx}..{maxx}, y {miny}..{maxy} of {w}x{h}")
    # RGBA print layer with soft-keyed alpha, cropped to bbox (+margin)
    m = 6
    minx, miny = max(0, minx-m), max(0, miny-m)
    maxx, maxy = min(w-1, maxx+m), min(h-1, maxy+m)
    crop = im.crop((minx, miny, maxx+1, maxy+1)).convert('RGBA')
    cp = crop.load()
    cw, ch = crop.size
    for y in range(ch):
        for x in range(cw):
            r, g, b, _ = cp[x, y]
            dist = abs(r-bg[0]) + abs(g-bg[1]) + abs(b-bg[2])
            a = max(0, min(255, int(dist * 1.6)))
            cp[x, y] = (r, g, b, a)
    return crop

def compose(print_img, size, fit_frac, with_bg):
    canvas = Image.new('RGBA', (size, size), BG + (255,) if with_bg else (0,0,0,0))
    pw, ph = print_img.size
    scale = min(size * fit_frac / pw, size * fit_frac / ph)
    nw, nh = max(1, int(pw*scale)), max(1, int(ph*scale))
    resized = print_img.resize((nw, nh), Image.LANCZOS)
    canvas.alpha_composite(resized, ((size-nw)//2, (size-nh)//2))
    return canvas.convert('RGBA')

def main():
    print_img = load_print()
    os.makedirs(OUT, exist_ok=True)
    root = os.path.join(os.path.dirname(__file__), '..', 'android-assets')
    for name, px in {'mdpi':48,'hdpi':72,'xhdpi':96,'xxhdpi':144,'xxxhdpi':192}.items():
        compose(print_img, px, 0.5152, True).save(os.path.join(OUT, f'ic_launcher_{name}.png'))
        compose(print_img, px, 0.5152, True).save(os.path.join(OUT, f'ic_launcher_round_{name}.png'))
        fg = int(px * 108 / 48)
        compose(print_img, fg, 0.3864, False).save(os.path.join(OUT, f'ic_launcher_foreground_{name}.png'))
    compose(print_img, 512, 0.5152, True).save(os.path.join(root, 'icon-512.png'))
    print("icons generated in android-assets/mipmap/")

if __name__ == '__main__':
    main()
