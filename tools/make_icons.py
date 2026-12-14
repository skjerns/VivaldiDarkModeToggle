"""Regenerate the toolbar icons (moon = dark mode off, sun = dark mode on)."""
import math
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
SS = 8  # supersampling factor for smooth edges
MOON = (120, 134, 200, 255)
SUN = (245, 170, 35, 255)


def moon(size):
    s = size * SS
    im = Image.new("RGBA", (s, s))
    mask = Image.new("L", (s, s))
    d = ImageDraw.Draw(mask)
    r = s * 0.40
    cx = cy = s / 2
    d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=255)
    ox, oy = cx + r * 0.55, cy - r * 0.45
    r2 = r * 0.85
    d.ellipse((ox - r2, oy - r2, ox + r2, oy + r2), fill=0)
    im.paste(Image.new("RGBA", (s, s), MOON), mask=mask)
    return im.resize((size, size), Image.LANCZOS)


def sun(size):
    s = size * SS
    im = Image.new("RGBA", (s, s))
    d = ImageDraw.Draw(im)
    c = s / 2
    r = s * 0.22
    d.ellipse((c - r, c - r, c + r, c + r), fill=SUN)
    w = max(SS, s * 0.085)
    for i in range(8):
        a = i * math.pi / 4
        r0, r1 = s * 0.32, s * 0.46
        p0 = (c + r0 * math.cos(a), c + r0 * math.sin(a))
        p1 = (c + r1 * math.cos(a), c + r1 * math.sin(a))
        d.line((p0, p1), fill=SUN, width=round(w))
        for p in (p0, p1):  # round caps
            d.ellipse((p[0] - w / 2, p[1] - w / 2, p[0] + w / 2, p[1] + w / 2), fill=SUN)
    return im.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    for size in (16, 32, 48, 128):
        moon(size).save(OUT / f"moon-{size}.png")
        sun(size).save(OUT / f"sun-{size}.png")
