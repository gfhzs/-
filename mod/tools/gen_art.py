# -*- coding: utf-8 -*-
"""
星海云乐 · Starcloud Music — Stellaris mod artwork generator.

Generates original artwork only (no Paradox / Stellaris assets):
  mod/starcloud-music/gfx/interface/starcloud/panel_bg.tga   (600x615 RGBA, panel background)
  mod/starcloud-music/thumbnail.png                         (512x512 RGBA, descriptor / workshop thumbnail)

Run with the bundled Python (Pillow + numpy):
  python mod/tools/gen_art.py
"""
import math
import os
import random
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
MOD_ROOT = os.path.normpath(os.path.join(HERE, "..", "starcloud-music"))

# --- palette -----------------------------------------------------------------
BG_TOP = (5, 9, 17)
BG_BOT = (7, 15, 26)
TEAL = (111, 231, 219)
TEAL_DIM = (58, 169, 166)
GOLD = (232, 200, 138)
GOLD_BRIGHT = (247, 227, 184)
GOLD_DIM = (169, 138, 84)
WHITE = (233, 242, 244)
MUTED = (140, 163, 173)

S = 3  # supersampling factor for the panel

# layout constants (logical px, panel 600x615) — keep in sync with interface/musicplayer.gui
PANEL_W, PANEL_H = 600, 615
STATUS_RECT = (26, 106, 574, 190)
ROW_X0, ROW_X1 = 30, 570
ROW_Y0, ROW_H, ROW_GAP = 232, 32, 4
ROW_COUNT = 5
LIB_RECT = (26, 418, 574, 508)
DIV_HK = 244  # vertical divider between key and description inside rows


def sc(v):
    """logical -> supersampled int"""
    return int(round(v * S))


def sc_pt(x, y):
    return (sc(x), sc(y))


def hex_points(cx, cy, r, rot=0.0):
    """pointy-top hexagon vertices (logical coords)"""
    pts = []
    for i in range(6):
        a = math.radians(60 * i - 90 + rot)
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def star4_points(cx, cy, r_long, r_short):
    pts = []
    for i in range(8):
        a = math.radians(45 * i - 90)
        r = r_long if i % 2 == 0 else r_short
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def lerp_color(c1, c2, t):
    t = max(0.0, min(1.0, t))
    return tuple(int(round(c1[i] + (c2[i] - c1[i]) * t)) for i in range(3))


def draw_emblem(draw, cx, cy, r, emu_glow=True):
    """Starcloud emblem: hexagon + orbit + 4-point star + satellite dot (original mark)."""
    # gradient hexagon stroke, teal (top-left) -> gold (bottom-right)
    verts = hex_points(cx, cy, r)
    for i in range(6):
        x0, y0 = verts[i]
        x1, y1 = verts[(i + 1) % 6]
        steps = 26
        for k in range(steps):
            t0, t1 = k / steps, (k + 1) / steps
            ax, ay = x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0
            bx, by = x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1
            tx = ((ax + bx) / 2 - (cx - r)) / (2 * r)
            ty = ((ay + by) / 2 - (cy - r)) / (2 * r)
            col = lerp_color(TEAL, GOLD, (tx * 0.55 + ty * 0.45))
            draw.line([sc_pt(ax, ay), sc_pt(bx, by)], fill=col + (245,), width=max(2, sc(1.8)))
    # orbit ellipse, rotated -28 deg
    ang = math.radians(-28)
    rx, ry = r * 0.64, r * 0.255
    pts = []
    for i in range(97):
        t = 2 * math.pi * i / 96
        ex, ey = rx * math.cos(t), ry * math.sin(t)
        pts.append((cx + ex * math.cos(ang) - ey * math.sin(ang),
                    cy + ex * math.sin(ang) + ey * math.cos(ang)))
    draw.line([sc_pt(x, y) for x, y in pts], fill=TEAL + (205,), width=max(1, int(sc(1.25))))
    # 4-point star at center
    st = star4_points(cx, cy, r * 0.44, r * 0.125)
    draw.polygon([sc_pt(x, y) for x, y in st], fill=GOLD + (255,))
    # satellite dot on orbit (brand mark: upper-right)
    dx, dy = r * 0.53, r * 0.35
    ox = cx + dx * math.cos(ang) - (-dy) * math.sin(ang)
    oy = cy + dx * math.sin(ang) + (-dy) * math.cos(ang)
    dr = r * 0.1
    draw.ellipse([sc(ox - dr), sc(oy - dr), sc(ox + dr), sc(oy + dr)], fill=TEAL + (255,))
    draw.ellipse([sc(ox - dr * 0.45), sc(oy - dr * 0.45), sc(ox + dr * 0.45), sc(oy + dr * 0.45)],
                 fill=GOLD_BRIGHT + (255,))


def make_panel():
    W, H = PANEL_W * S, PANEL_H * S
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    xl = xx / S
    yl = yy / S

    # ---- base vertical gradient ------------------------------------------
    t = (yl / PANEL_H)[..., None]
    bg = np.array(BG_TOP, dtype=np.float32) * (1 - t) + np.array(BG_BOT, dtype=np.float32) * t
    bg = np.repeat(bg, 1, axis=0)

    def add_glow(cx, cy, radius, color, strength):
        nonlocal bg
        d2 = ((xl - cx) ** 2 + (yl - cy) ** 2) / (radius * radius)
        w = np.exp(-d2 * 2.2) * strength
        bg = bg + np.array(color, dtype=np.float32)[None, None, :] * w[..., None]

    # deep-space glows: teal behind emblem, cool blue top-right, warm gold bottom-right
    add_glow(54, 44, 250, (18, 92, 88), 1.05)
    add_glow(470, 70, 300, (10, 44, 66), 0.85)
    add_glow(540, 590, 280, (74, 52, 24), 0.62)
    add_glow(90, 560, 260, (8, 40, 50), 0.55)
    add_glow(300, 360, 420, (5, 15, 24), 0.65)
    bg = np.clip(bg, 0, 255).astype(np.uint8)
    base = Image.fromarray(bg, "RGB").convert("RGBA")
    draw = ImageDraw.Draw(base, "RGBA")

    # ---- hex grid (subtle) ------------------------------------------------
    hr = 29.0
    hw = math.sqrt(3) * hr
    hv = 1.5 * hr
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid, "RGBA")
    for row in range(-1, int(PANEL_H / hv) + 2):
        for col in range(-1, int(PANEL_W / hw) + 2):
            cx = col * hw + (hw / 2 if row % 2 else 0)
            cy = row * hv
            if cx < -40 or cx > PANEL_W + 40 or cy < -40 or cy > PANEL_H + 40:
                continue
            pts = hex_points(cx, cy, hr * 0.94)
            # fade grid towards the centre cards, stronger near edges
            gd.line([sc_pt(x, y) for x, y in pts + [pts[0]]],
                    fill=(110, 220, 212, 15), width=max(1, int(sc(0.8))))
    # a few "lit" hex nodes in the corners / header
    for (hx0, hy0, ha) in [(18, 66, 42), (580, 42, 40), (580, 590, 36), (20, 588, 34),
                           (106, 14, 30), (548, 128, 28)]:
        pts = hex_points(hx0, hy0, 13)
        gd.line([sc_pt(x, y) for x, y in pts + [pts[0]]], fill=GOLD + (ha,), width=max(1, int(sc(1.0))))
    base = Image.alpha_composite(base, grid)
    draw = ImageDraw.Draw(base, "RGBA")

    # ---- orbital arcs (observatory motif, upper right) --------------------
    def arc(cx, cy, rx, ry, rot_deg, t0, t1, color, width, steps=120):
        rot = math.radians(rot_deg)
        pts = []
        for i in range(steps + 1):
            th = t0 + (t1 - t0) * i / steps
            ex, ey = rx * math.cos(th), ry * math.sin(th)
            pts.append((cx + ex * math.cos(rot) - ey * math.sin(rot),
                        cy + ex * math.sin(rot) + ey * math.cos(rot)))
        draw.line([sc_pt(x, y) for x, y in pts], fill=color, width=max(1, int(sc(width))))

    arc(505, 44, 250, 96, -16, math.radians(168), math.radians(352), GOLD + (64,), 1.0)
    arc(505, 44, 232, 84, -16, math.radians(182), math.radians(338), TEAL + (46,), 0.9)
    arc(505, 44, 268, 108, -16, math.radians(196), math.radians(300), TEAL + (30,), 0.8)
    # little bodies on the arc
    for (th, col, rr) in [(math.radians(322), GOLD + (210,), 2.0), (math.radians(292), TEAL + (190,), 1.5),
                          (math.radians(252), GOLD + (150,), 1.3)]:
        rot = math.radians(-16)
        ex, ey = 250 * math.cos(th), 96 * math.sin(th)
        px = 505 + ex * math.cos(rot) - ey * math.sin(rot)
        py = 44 + ex * math.sin(rot) + ey * math.cos(rot)
        draw.ellipse([sc(px - rr), sc(py - rr), sc(px + rr), sc(py + rr)], fill=col)

    # ---- stars -------------------------------------------------------------
    rnd = random.Random(20261219)
    for _ in range(190):
        sx = rnd.uniform(9, PANEL_W - 9)
        sy = rnd.uniform(9, PANEL_H - 9)
        rr = rnd.choice([0.45, 0.5, 0.55, 0.65, 0.8, 1.0])
        a = rnd.randint(38, 165)
        col = rnd.choice([(255, 255, 255), (200, 240, 255), (255, 236, 200), (150, 235, 228)])
        # keep stars dim behind the main text cards
        if 100 < sy < 515 and 30 < sx < 570:
            a = int(a * 0.55)
        draw.ellipse([sc(sx - rr), sc(sy - rr), sc(sx + rr), sc(sy + rr)], fill=col + (a,))
    for (sx, sy, rr, col) in [(303, 22, 1.6, WHITE), (474, 19, 1.4, TEAL), (566, 86, 1.3, GOLD),
                              (26, 200, 1.2, WHITE), (585, 300, 1.3, TEAL), (16, 470, 1.3, GOLD),
                              (296, 596, 1.4, GOLD_BRIGHT), (336, 590, 1.1, TEAL)]:
        for k, a in ((2.6, 26), (1.7, 70), (1.0, 190)):
            draw.ellipse([sc(sx - rr * k), sc(sy - rr * k), sc(sx + rr * k), sc(sy + rr * k)], fill=col + (a,))
        draw.line([sc_pt(sx - rr * 4.2, sy), sc_pt(sx + rr * 4.2, sy)], fill=col + (80,), width=max(1, sc(0.5)))
        draw.line([sc_pt(sx, sy - rr * 4.2), sc_pt(sx, sy + rr * 4.2)], fill=col + (80,), width=max(1, sc(0.5)))

    # ---- outer frame + corner brackets ------------------------------------
    def rrect(box, radius, outline=None, fill=None, width=1.0):
        x0, y0, x1, y1 = box
        draw.rounded_rectangle([sc(x0), sc(y0), sc(x1), sc(y1)], radius=sc(radius),
                               outline=outline, fill=fill, width=max(1, int(round(width * S))))

    rrect((9, 9, 591, 606), 12, outline=GOLD + (70,), width=1.0)
    rrect((12.5, 12.5, 587.5, 602.5), 10, outline=TEAL + (26,), width=0.8)
    # gold corner brackets
    for (cxp, cyp, dx, dy) in [(18, 18, 1, 1), (582, 18, -1, 1), (18, 597, 1, -1), (582, 597, -1, -1)]:
        draw.line([sc_pt(cxp, cyp + dy * 15), sc_pt(cxp, cyp), sc_pt(cxp + dx * 15, cyp)],
                  fill=GOLD + (210,), width=max(2, int(sc(1.6))), joint="curve")
        # tiny stud
        draw.ellipse([sc(cxp - 2.2), sc(cyp - 2.2), sc(cxp + 2.2), sc(cyp + 2.2)], fill=GOLD_BRIGHT + (230,))

    # ---- header ------------------------------------------------------------
    draw_emblem(draw, 52, 50, 23)
    # header hairline with centre diamond
    for x in range(26, 292, 1):
        a = int(120 * min(1.0, (x - 26) / 40) * min(1.0, (292 - x) / 40))
        draw.line([sc_pt(x, 100), sc_pt(x + 1, 100)], fill=GOLD + (a,), width=max(1, sc(1)))
    for x in range(308, 574, 1):
        a = int(120 * min(1.0, (x - 308) / 40) * min(1.0, (574 - x) / 40))
        draw.line([sc_pt(x, 100), sc_pt(x + 1, 100)], fill=GOLD + (a,), width=max(1, sc(1)))
    draw.line([sc_pt(264, 100), sc_pt(292, 100)], fill=TEAL + (70,), width=max(1, sc(1)))
    draw.line([sc_pt(308, 100), sc_pt(336, 100)], fill=TEAL + (70,), width=max(1, sc(1)))
    dia = [(300, 95.2), (305.2, 100), (300, 104.8), (294.8, 100)]
    draw.polygon([sc_pt(x, y) for x, y in dia], fill=GOLD + (235,))
    draw.ellipse([sc(297.2), sc(97.2), sc(302.8), sc(102.8)], fill=GOLD_BRIGHT + (255,))

    # ---- status card -------------------------------------------------------
    def card(box, radius=9, top=(12, 31, 48), bot=(8, 21, 35), alpha=238,
             border=(120, 220, 215, 84), top_highlight=True):
        x0, y0, x1, y1 = box
        # vertical gradient fill clipped to rounded rect
        cardmask = Image.new("L", (W, H), 0)
        ImageDraw.Draw(cardmask).rounded_rectangle([sc(x0), sc(y0), sc(x1), sc(y1)], radius=sc(radius), fill=255)
        grad = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ga = np.zeros((H, W, 4), dtype=np.uint8)
        tt = np.clip((yl - y0) / max(1.0, (y1 - y0)), 0, 1)
        for c in range(3):
            ga[..., c] = (top[c] * (1 - tt) + bot[c] * tt).astype(np.uint8)
        ga[..., 3] = alpha
        grad = Image.fromarray(ga, "RGBA")
        base.alpha_composite(Image.composite(grad, Image.new("RGBA", (W, H), (0, 0, 0, 0)), cardmask))
        rrect((x0, y0, x1, y1), radius, outline=border, width=1.0)
        if top_highlight:
            draw.line([sc_pt(x0 + radius + 4, y0 + 1), sc_pt(x1 - radius - 4, y0 + 1)],
                      fill=(255, 255, 255, 16), width=max(1, sc(0.8)))

    card(STATUS_RECT)
    # gold accent bar on the left of status card
    draw.rounded_rectangle([sc(26), sc(117), sc(29.4), sc(179)], radius=sc(1.6), fill=GOLD + (235,))
    draw.rounded_rectangle([sc(26.7), sc(120), sc(27.9), sc(176)], radius=sc(0.6), fill=GOLD_BRIGHT + (255,))

    # status icon: hexagon with "muted speaker"
    icx, icy = 54, 148
    draw.line([sc_pt(x, y) for x, y in hex_points(icx, icy, 19) + [hex_points(icx, icy, 19)[0]]],
              fill=TEAL + (120,), width=max(1, int(sc(1.0))))
    spk = [(45, 144.5), (49.5, 144.5), (56, 138.5), (56, 157.5), (49.5, 151.5), (45, 151.5)]
    draw.polygon([sc_pt(x, y) for x, y in spk], fill=GOLD + (245,))
    for (ax, ay, bx, by) in [(61, 143.5, 69.5, 152.5), (61, 152.5, 69.5, 143.5)]:
        draw.line([sc_pt(ax, ay), sc_pt(bx, by)], fill=GOLD + (245,), width=max(2, int(sc(2.2))))
        # round-ish caps
        for (px, py) in [(ax, ay), (bx, by)]:
            draw.ellipse([sc(px - 1.3), sc(py - 1.3), sc(px + 1.3), sc(py + 1.3)], fill=GOLD + (245,))

    # small "OFFLINE" tag at the right side of the status card
    tag = (468, 118, 558, 138)
    draw.rounded_rectangle([sc(tag[0]), sc(tag[1]), sc(tag[2]), sc(tag[3])], radius=sc(10),
                           fill=(40, 30, 16, 170), outline=GOLD + (150,), width=max(1, int(sc(1.0))))
    draw.ellipse([sc(478), sc(125.5), sc(483), sc(130.5)], fill=(255, 123, 114, 230))
    # (the text "OFFLINE" itself is rendered by the engine as sc_status_en; the tag only frames it)

    # ---- hotkey rows -------------------------------------------------------
    for i in range(ROW_COUNT):
        y0 = ROW_Y0 + i * (ROW_H + ROW_GAP)
        y1 = y0 + ROW_H
        card((ROW_X0, y0, ROW_X1, y1), radius=6, top=(14, 32, 50), bot=(10, 24, 39), alpha=210,
             border=(120, 220, 215, 36), top_highlight=False)
        accent = GOLD if i < ROW_COUNT - 1 else TEAL
        draw.rounded_rectangle([sc(ROW_X0), sc(y0 + 7), sc(ROW_X0 + 3), sc(y1 - 7)], radius=sc(1.4),
                               fill=accent + (220,))
        draw.line([sc_pt(DIV_HK, y0 + 8), sc_pt(DIV_HK, y1 - 8)], fill=TEAL + (40,), width=max(1, sc(0.9)))
        # tiny chevron decoration at far right
        draw.line([sc_pt(556, y0 + 13), sc_pt(561, y0 + 16), sc_pt(556, y0 + 19)],
                  fill=GOLD + (92,), width=max(2, int(sc(1.4))), joint="curve")

    # ---- native library box ------------------------------------------------
    card(LIB_RECT, radius=9, top=(8, 22, 36), bot=(6, 16, 28), alpha=225,
         border=(120, 220, 215, 62), top_highlight=False)
    # corner ticks inside library box
    for (cxp, cyp, dx, dy) in [(35, 427, 1, 1), (565, 427, -1, 1), (35, 499, 1, -1), (565, 499, -1, -1)]:
        draw.line([sc_pt(cxp, cyp + dy * 8), sc_pt(cxp, cyp), sc_pt(cxp + dx * 8, cyp)],
                  fill=GOLD + (140,), width=max(1, int(sc(1.1))))
    # library icon: hexagon with list lines
    lcx, lcy = 54, 446
    hexl = hex_points(lcx, lcy, 16)
    draw.line([sc_pt(x, y) for x, y in hexl + [hexl[0]]], fill=TEAL + (130,), width=max(1, int(sc(1.1))))
    for k, yy0 in enumerate((439, 445, 451)):
        w = (11, 14, 9)[k]
        draw.line([sc_pt(lcx - 7, yy0), sc_pt(lcx - 7 + w, yy0)], fill=GOLD + (225,), width=max(2, int(sc(1.7))))
        draw.ellipse([sc(lcx - 10.2), sc(yy0 - 1.3), sc(lcx - 7.6), sc(yy0 + 1.3)], fill=TEAL + (210,))

    # ---- hints + footer ----------------------------------------------------
    # divider above hints
    for x in range(26, 574, 1):
        a = int(58 * min(1.0, (x - 26) / 60) * min(1.0, (574 - x) / 60))
        draw.line([sc_pt(x, 518), sc_pt(x + 1, 518)], fill=TEAL + (a,), width=max(1, sc(1)))

    for x in range(26, 574, 1):
        a = int(86 * min(1.0, (x - 26) / 60) * min(1.0, (574 - x) / 60))
        draw.line([sc_pt(x, 564), sc_pt(x + 1, 564)], fill=GOLD + (a,), width=max(1, sc(1)))
    dia2 = [(300, 560.6), (303.6, 564), (300, 567.4), (296.4, 564)]
    draw.polygon([sc_pt(x, y) for x, y in dia2], fill=GOLD + (200,))

    # ---- rounded panel mask + soft shadow ----------------------------------
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).rounded_rectangle([sc(6), sc(6), sc(594), sc(609)], radius=sc(13), fill=255)
    panel = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    panel.paste(base, (0, 0), mask)

    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([sc(5), sc(7), sc(595), sc(611)], radius=sc(14), fill=(0, 0, 0, 150))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=sc(3.4)))
    out = Image.alpha_composite(shadow, panel)
    out = out.resize((PANEL_W, PANEL_H), Image.LANCZOS)
    return out


def make_thumbnail():
    """512x512 brand card for descriptor.mod / workshop thumbnail (original art)."""
    TS = 2
    W = 512 * TS
    H = 512 * TS
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    xl, yl = xx / TS, yy / TS
    t = (yl / 512.0)[..., None]
    bg = np.array((6, 11, 20), dtype=np.float32) * (1 - t) + np.array((8, 18, 31), dtype=np.float32) * t
    for (cx, cy, radius, color, strength) in [
        (140, 120, 300, (18, 92, 88), 1.0),
        (420, 400, 260, (72, 52, 26), 0.62),
        (400, 90, 240, (10, 44, 66), 0.8),
    ]:
        d2 = ((xl - cx) ** 2 + (yl - cy) ** 2) / (radius * radius)
        w = np.exp(-d2 * 2.2) * strength
        bg = bg + np.array(color, dtype=np.float32)[None, None, :] * w[..., None]
    bg = np.clip(bg, 0, 255).astype(np.uint8)
    img = Image.fromarray(bg, "RGB").convert("RGBA")
    draw = ImageDraw.Draw(img, "RGBA")

    def T(v):
        return int(round(v * TS))

    # hex grid
    grid = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(grid, "RGBA")
    hr = 34
    hw, hv = math.sqrt(3) * hr, 1.5 * hr
    for row in range(-1, 12):
        for col in range(-1, 11):
            cx = col * hw + (hw / 2 if row % 2 else 0)
            cy = row * hv
            pts = hex_points(cx, cy, hr * 0.94)
            gd.line([(T(x), T(y)) for x, y in pts + [pts[0]]], fill=(110, 220, 212, 16), width=2)
    img = Image.alpha_composite(img, grid)
    draw = ImageDraw.Draw(img, "RGBA")

    # stars
    rnd = random.Random(7)
    for _ in range(130):
        sx, sy = rnd.uniform(12, 500), rnd.uniform(12, 500)
        rr = rnd.choice([0.6, 0.8, 1.0, 1.3])
        a = rnd.randint(40, 170)
        col = rnd.choice([(255, 255, 255), (200, 240, 255), (255, 236, 200), (150, 235, 228)])
        draw.ellipse([T(sx - rr), T(sy - rr), T(sx + rr), T(sy + rr)], fill=col + (a,))

    # orbital arcs
    def arc(cx, cy, rx, ry, rot_deg, t0, t1, color, width):
        rot = math.radians(rot_deg)
        pts = []
        for i in range(121):
            th = t0 + (t1 - t0) * i / 120
            ex, ey = rx * math.cos(th), ry * math.sin(th)
            pts.append((cx + ex * math.cos(rot) - ey * math.sin(rot),
                        cy + ex * math.sin(rot) + ey * math.cos(rot)))
        draw.line([(T(x), T(y)) for x, y in pts], fill=color, width=max(1, T(width)))

    arc(410, 120, 280, 110, -18, math.radians(160), math.radians(350), GOLD + (72,), 1.4)
    arc(410, 120, 256, 96, -18, math.radians(182), math.radians(336), TEAL + (54,), 1.2)

    # frame
    draw.rounded_rectangle([T(16), T(16), T(496), T(496)], radius=T(18), outline=GOLD + (110,), width=T(2))
    draw.rounded_rectangle([T(23), T(23), T(489), T(489)], radius=T(14), outline=TEAL + (34,), width=T(1.2))
    for (cxp, cyp, dx, dy) in [(34, 34, 1, 1), (478, 34, -1, 1), (34, 478, 1, -1), (478, 478, -1, -1)]:
        draw.line([(T(cxp), T(cyp + dy * 26)), (T(cxp), T(cyp)), (T(cxp + dx * 26), T(cyp))],
                  fill=GOLD + (225,), width=T(2.4))

    # emblem (big, upper centre)
    # draw at 2x coordinates: same function draws in supersampled space; call helper with T-converted logic
    # emulate by drawing on a temp 3x layer? simpler: inline drawing mapping through T by temporarily scaling
    def emblem_scaled(cx, cy, r):
        verts = hex_points(cx, cy, r)
        for i in range(6):
            x0, y0 = verts[i]
            x1, y1 = verts[(i + 1) % 6]
            steps = 30
            for k in range(steps):
                t0, t1 = k / steps, (k + 1) / steps
                ax, ay = x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0
                bx, by = x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1
                tx = ((ax + bx) / 2 - (cx - r)) / (2 * r)
                ty = ((ay + by) / 2 - (cy - r)) / (2 * r)
                col = lerp_color(TEAL, GOLD, (tx * 0.55 + ty * 0.45))
                draw.line([(T(ax), T(ay)), (T(bx), T(by))], fill=col + (250,), width=max(2, T(2.6)))
        ang = math.radians(-28)
        rx, ry = r * 0.64, r * 0.255
        pts = []
        for i in range(97):
            th = 2 * math.pi * i / 96
            ex, ey = rx * math.cos(th), ry * math.sin(th)
            pts.append((cx + ex * math.cos(ang) - ey * math.sin(ang),
                        cy + ex * math.sin(ang) + ey * math.cos(ang)))
        draw.line([(T(x), T(y)) for x, y in pts], fill=TEAL + (215,), width=max(2, T(1.8)))
        st = star4_points(cx, cy, r * 0.44, r * 0.125)
        draw.polygon([(T(x), T(y)) for x, y in st], fill=GOLD + (255,))
        dx, dy = r * 0.53, r * 0.35
        ox = cx + dx * math.cos(ang) - (-dy) * math.sin(ang)
        oy = cy + dx * math.sin(ang) + (-dy) * math.cos(ang)
        dr = r * 0.1
        draw.ellipse([T(ox - dr), T(oy - dr), T(ox + dr), T(oy + dr)], fill=TEAL + (255,))
        draw.ellipse([T(ox - dr * 0.45), T(oy - dr * 0.45), T(ox + dr * 0.45), T(oy + dr * 0.45)],
                     fill=GOLD_BRIGHT + (255,))

    emblem_scaled(256, 150, 56)

    # texts (original brand typography; serif CJK + Orbitron latin)
    game_fonts = r"D:\SteamLibrary\steamapps\common\Stellaris\gfx\fonts"
    serif = os.path.join(game_fonts, "NotoSansCJKsc-Medium.otf")
    orbitron = os.path.join(game_fonts, "Orbitron-Regular.ttf")
    win_fonts = r"C:\Windows\Fonts"
    stzhong = os.path.join(win_fonts, "STZHONGS.TTF")
    bahn = os.path.join(win_fonts, "bahnschrift.ttf")

    def load_font(path, size, variation=None):
        try:
            f = ImageFont.truetype(path, size)
            if variation is not None:
                try:
                    f.set_variation_by_axes([variation])
                except Exception:
                    pass
            return f
        except Exception as e:
            print("font fallback:", path, e)
            return ImageFont.truetype(serif, size)

    f_stzhong = load_font(stzhong, T(74))
    f_orb_big = load_font(orbitron, T(34))
    f_orb_mid = load_font(orbitron, T(20))
    f_orb_small = load_font(orbitron, T(15))
    f_bahn = load_font(bahn, T(16))

    def ctext(text, font, y, fill, tracking=0, x_center=256):
        if tracking:
            # manual letter spacing
            widths = []
            for ch in text:
                bb = font.getbbox(ch)
                widths.append(bb[2] - bb[0] + T(tracking))
            total = sum(widths) - T(tracking)
            x = x_center * TS - total / 2
            for ch, w in zip(text, widths):
                bb = font.getbbox(ch)
                draw.text((x - bb[0], y), ch, font=font, fill=fill)
                x += w
        else:
            bb = font.getbbox(text)
            draw.text((x_center * TS - (bb[2] - bb[0]) / 2 - bb[0], y), text, font=font, fill=fill)

    # title: 星海云乐 (serif, warm white-gold)
    ctext("星海云乐", f_stzhong, T(226), GOLD_BRIGHT + (255,), tracking=10)
    # gold rule with diamond
    yline = T(330)
    for (xa, xb) in [(120, 238), (274, 392)]:
        draw.line([(T(xa), yline), (T(xb), yline)], fill=GOLD + (140,), width=T(1.4))
    dia = [(256, 323), (263, 330), (256, 337), (249, 330)]
    draw.polygon([(T(x), T(y)) for x, y in dia], fill=GOLD + (240,))
    ctext("STARCLOUD MUSIC", load_font(orbitron, T(27)), T(352), GOLD + (245,), tracking=5)
    ctext("NATIVE AUDIO BRIDGE", f_orb_small, T(402), TEAL + (225,), tracking=5)
    # bottom line: Latin in Bahnschrift + CJK in Noto (Bahnschrift has no CJK glyphs)
    f_cn_small = load_font(serif, T(17))
    seg1, seg2 = "STELLARIS COMPANION  ·  ", "星海终端"
    w1 = sum(f_bahn.getbbox(ch)[2] - f_bahn.getbbox(ch)[0] + T(2) for ch in seg1)
    w2 = sum(f_cn_small.getbbox(ch)[2] - f_cn_small.getbbox(ch)[0] + T(2) for ch in seg2)
    x = 256 * TS - (w1 + w2) / 2
    for ch, f in [(c, f_bahn) for c in seg1] + [(c, f_cn_small) for c in seg2]:
        bb = f.getbbox(ch)
        draw.text((x - bb[0], T(440)), ch, font=f, fill=MUTED + (235,))
        x += bb[2] - bb[0] + T(2)

    out = img.resize((512, 512), Image.LANCZOS)
    return out


def main():
    out_dir = os.path.join(MOD_ROOT, "gfx", "interface", "starcloud")
    os.makedirs(out_dir, exist_ok=True)
    tmp_dir = os.environ.get("SC_ART_PREVIEW", os.path.join(os.environ.get("TEMP", "."), "sc_art_preview"))
    os.makedirs(tmp_dir, exist_ok=True)

    panel = make_panel()
    panel_path = os.path.join(out_dir, "panel_bg.tga")
    panel.save(panel_path, format="TGA")
    panel.save(os.path.join(tmp_dir, "panel_bg_preview.png"), format="PNG")
    print("wrote", panel_path, panel.size, panel.mode)

    # transparent helper sprite + native-library track row fallback
    blank = Image.new("RGBA", (4, 4), (0, 0, 0, 0))
    blank.save(os.path.join(out_dir, "invisible.tga"), format="TGA")

    row = Image.new("RGBA", (500, 30), (0, 0, 0, 0))
    rd = ImageDraw.Draw(row, "RGBA")
    rd.rounded_rectangle([0, 0, 499, 29], radius=5, fill=(10, 26, 42, 215), outline=(120, 220, 215, 42), width=1)
    rd.rounded_rectangle([0, 6, 2, 23], radius=1, fill=GOLD + (210,))
    row.save(os.path.join(out_dir, "track_row.tga"), format="TGA")

    thumb = make_thumbnail()
    thumb_path = os.path.join(MOD_ROOT, "thumbnail.png")
    thumb.save(thumb_path, format="PNG", optimize=True)
    thumb.save(os.path.join(tmp_dir, "thumbnail_preview.png"), format="PNG")
    print("wrote", thumb_path, thumb.size, thumb.mode)


if __name__ == "__main__":
    main()
