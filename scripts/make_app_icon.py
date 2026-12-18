"""Generate the Starcloud Music app icon, tray icon and .ico from code (no external art)."""
from PIL import Image, ImageDraw, ImageFilter
import math, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "app", "assets")
os.makedirs(OUT, exist_ok=True)

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
px = img.load()

# deep-space radial gradient rounded-square background
for y in range(S):
    for x in range(S):
        dx, dy = (x - S / 2) / (S / 2), (y - S / 2) / (S / 2)
        r = math.sqrt(dx * dx + dy * dy)
        t = min(1.0, r / 1.45)
        # center teal-navy -> edge near black
        cr = int(8 + 10 * (1 - t)); cg = int(22 + 34 * (1 - t) ** 2); cb = int(38 + 44 * (1 - t) ** 2)
        px[x, y] = (cr, cg, cb, 255)

# clip to rounded square
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([18, 18, S - 18, S - 18], radius=210, fill=255)
img.putalpha(mask)

glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)

# starfield
import random
random.seed(20261219)
for _ in range(130):
    x = random.randint(60, S - 60); y = random.randint(60, S - 60)
    a = random.randint(40, 150); rr = random.choice([1, 1, 1, 2, 2, 3])
    gd.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(200, 240, 245, a))

# orbital arcs
for rad, alpha, width in [(340, 72, 3), (262, 110, 4)]:
    gd.arc([S / 2 - rad, S / 2 - rad, S / 2 + rad, S / 2 + rad], 205, 335, fill=(111, 231, 219, alpha), width=width)
    gd.arc([S / 2 - rad, S / 2 - rad, S / 2 + rad, S / 2 + rad], 30, 145, fill=(232, 200, 138, alpha), width=width)

# large gold ring (planet orbit)
gd.ellipse([S / 2 - 300, S / 2 - 300, S / 2 + 300, S / 2 + 300], outline=(232, 200, 138, 170), width=5)

# central planet / record disc
for i in range(120, 0, -1):
    rr = i * 1.45
    a = int(8 + 90 * (i / 120) ** 2)
    gd.ellipse([S / 2 - rr, S / 2 - rr, S / 2 + rr, S / 2 + rr], fill=(10, 42, 58, a))
gd.ellipse([S / 2 - 176, S / 2 - 176, S / 2 + 176, S / 2 + 176], fill=(7, 24, 38, 255), outline=(111, 231, 219, 200), width=5)
gd.ellipse([S / 2 - 134, S / 2 - 134, S / 2 + 134, S / 2 + 134], outline=(232, 200, 138, 130), width=3)
gd.ellipse([S / 2 - 96, S / 2 - 96, S / 2 + 96, S / 2 + 96], outline=(111, 231, 219, 90), width=2)
gd.ellipse([S / 2 - 34, S / 2 - 34, S / 2 + 34, S / 2 + 34], fill=(232, 200, 138, 255))

img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(1.2)))

# hexagon star + music note (sharp layer)
sharp = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(sharp)

def hexagon(cx, cy, r, rot=math.pi / 6):
    return [(cx + r * math.cos(rot + i * math.pi / 3), cy + r * math.sin(rot + i * math.pi / 3)) for i in range(6)]

# outer thin hex frame
sd.line(hexagon(S / 2, S / 2, 394) + [hexagon(S / 2, S / 2, 394)[0]], fill=(232, 200, 138, 150), width=4)
for i, (cx, cy) in enumerate(hexagon(S / 2, S / 2, 394)):
    if i in (0, 2, 4):
        sd.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=(232, 200, 138, 255))

# four-point star / compass at center, in cyan-gold
def star4(cx, cy, r_out, r_in, fill):
    pts = []
    for i in range(8):
        ang = -math.pi / 2 + i * math.pi / 4
        r = r_out if i % 2 == 0 else r_in
        pts.append((cx + r * math.cos(ang), cy + r * math.sin(ang)))
    sd.polygon(pts, fill=fill)

star4(S / 2, S / 2, 150, 44, (236, 246, 246, 255))
star4(S / 2, S / 2, 150, 44, (111, 231, 219, 200))
sd.ellipse([S / 2 - 44, S / 2 - 44, S / 2 + 44, S / 2 + 44], fill=(5, 12, 20, 255))
sd.ellipse([S / 2 - 26, S / 2 - 26, S / 2 + 26, S / 2 + 26], fill=(232, 200, 138, 255))

# little note glyph in top-right corner inside ring
note = Image.new("RGBA", (S, S), (0, 0, 0, 0))
nd = ImageDraw.Draw(note)
nx, ny = 730, 280
nd.ellipse([nx - 34, ny + 36, nx + 20, ny + 84], fill=(232, 200, 138, 255))
nd.rectangle([nx + 10, ny - 84, nx + 22, ny + 60], fill=(232, 200, 138, 255))
nd.polygon([(nx + 10, ny - 84), (nx + 82, ny - 46), (nx + 82, ny - 14), (nx + 10, ny - 52)], fill=(232, 200, 138, 255))

img = Image.alpha_composite(img, sharp)
img = Image.alpha_composite(img, note)
img = img.filter(ImageFilter.SMOOTH)

icon = img.resize((512, 512), Image.LANCZOS)
icon.save(os.path.join(OUT, "icon.png"))
icon.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, "icon.ico"), sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])

# tray: transparent background, simpler high-contrast glyph
tray = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
td = ImageDraw.Draw(tray)
td.rounded_rectangle([4, 4, 60, 60], radius=14, fill=(6, 18, 30, 255), outline=(232, 200, 138, 255), width=2)
td.line(hexagon(32, 32, 23) + [hexagon(32, 32, 23)[0]], fill=(111, 231, 219, 220), width=2)
star4(32, 32, 15, 4.6, (232, 246, 246, 255))
td.ellipse([27, 27, 37, 37], fill=(232, 200, 138, 255))
tray.resize((32, 32), Image.LANCZOS).save(os.path.join(OUT, "tray.png"))
tray.resize((64, 64), Image.LANCZOS).save(os.path.join(OUT, "tray@2x.png"))

print("written:", ", ".join(sorted(os.listdir(OUT))))
