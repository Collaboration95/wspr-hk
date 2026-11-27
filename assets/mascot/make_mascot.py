#!/usr/bin/env python3
"""Pixel-art Sollu mascot and the README story banner.

    pip install -r assets/mascot/requirements.txt
    python3 assets/mascot/make_mascot.py          # writes the assets
    python3 assets/mascot/make_mascot.py --frames DIR   # also dumps review frames

Writes next to this file:
  banner.gif         looping story banner (2x, 1200 px wide, on its own cream panel)
  banner-static.png  first frame of the banner, for places that block GIFs
  sprite-sheet.png   the four mascot states x 8 frames (4x)
  icon.png           512 px idle mascot on a cream tile

Everything is drawn at 1 "logical" pixel and only ever scaled with nearest-neighbour.
Colours come from the "Warm Flow" palette in docs/design/DESIGN.md.
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

OUT = Path(__file__).resolve().parent


def hx(s: str) -> tuple[int, int, int]:
    s = s.lstrip("#")
    return tuple(int(s[i:i + 2], 16) for i in (0, 2, 4))


def mix(a, b, t: float):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


# --- palette (DESIGN.md "Warm Flow") ----------------------------------------
CREAM = hx("FFF6E5")
PAPER = hx("FFFDF8")
INK = hx("211A16")
MUTED = hx("8C8073")
LINE = hx("EADFCC")
MAR = hx("F4A62A")
SOFT = hx("FCE7BF")
TERRA = hx("E2603A")
VOICE = hx("EEDCFF")
VINK = hx("6E4A9E")
LEAF = hx("1F6B54")
CHAT = hx("F5ECDD")
# derived shades
MAR_HI = mix(MAR, PAPER, 0.55)
SEAM = mix(SOFT, MAR, 0.45)
CHEEK_L = mix(MAR, TERRA, 0.45)
CHEEK_R = mix(SOFT, TERRA, 0.35)
LINE_DK = mix(LINE, MUTED, 0.35)
VOICE_DK = mix(VOICE, VINK, 0.35)
SKY_DAY = hx("D9EEF2")
NIGHT = hx("3A3155")       # night wash behind the scene
NIGHT_DOT = hx("4E4470")
STAR = hx("FFF1C9")

# --- primitives ---------------------------------------------------------------


def layer(w, h):
    return Image.new("RGBA", (w, h), (0, 0, 0, 0))


def put(im, x, y, c):
    x, y = int(x), int(y)
    if 0 <= x < im.width and 0 <= y < im.height:
        im.putpixel((x, y), c + (255,))


def rect(im, x, y, w, h, c):
    if w <= 0 or h <= 0:
        return
    ImageDraw.Draw(im).rectangle([int(x), int(y), int(x + w - 1), int(y + h - 1)], fill=c + (255,))


def rrect(im, x, y, w, h, r, fill, edge=INK):
    x, y, w, h = int(x), int(y), int(w), int(h)
    ImageDraw.Draw(im).rounded_rectangle([x, y, x + w - 1, y + h - 1], radius=r, fill=fill + (255,),
                                         outline=(edge + (255,)) if edge else None, width=1)


def outline(lay: Image.Image, color=INK) -> Image.Image:
    """Add a 1px 4-neighbour outline around every opaque pixel of lay."""
    a = lay.getchannel("A").point(lambda v: 255 if v else 0)
    grown = a
    for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
        grown = ImageChops.lighter(grown, ImageChops.offset(a, dx, dy))
    ring = ImageChops.subtract(grown, a)
    res = layer(*lay.size)
    res.paste(Image.new("RGBA", lay.size, color + (255,)), (0, 0), ring)
    res.alpha_composite(lay)
    return res


def sprite(rows: list[str], key: dict) -> Image.Image:
    im = layer(max(len(r) for r in rows), len(rows))
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch in key:
                put(im, x, y, key[ch])
    return im


def paste(dst, src, x, y):
    dst.alpha_composite(src, (int(x), int(y)))


def pad(im, l=0, t=0, r=0, b=0):
    out = layer(im.width + l + r, im.height + t + b)
    out.alpha_composite(im, (l, t))
    return out


# --- tiny pixel font (3x5) ------------------------------------------------------
_GLYPHS = {
    "A": ".#.|#.#|###|#.#|#.#", "B": "##.|#.#|##.|#.#|##.", "C": ".##|#..|#..|#..|.##",
    "D": "##.|#.#|#.#|#.#|##.", "E": "###|#..|##.|#..|###", "F": "###|#..|##.|#..|#..",
    "G": ".##|#..|#.#|#.#|.##", "H": "#.#|#.#|###|#.#|#.#", "I": "###|.#.|.#.|.#.|###",
    "J": "..#|..#|..#|#.#|.#.", "K": "#.#|#.#|##.|#.#|#.#", "L": "#..|#..|#..|#..|###",
    "M": "#.#|###|###|#.#|#.#", "N": "##.|#.#|#.#|#.#|#.#", "O": ".#.|#.#|#.#|#.#|.#.",
    "P": "##.|#.#|##.|#..|#..", "Q": ".#.|#.#|#.#|#.#|.##", "R": "##.|#.#|##.|#.#|#.#",
    "S": ".##|#..|.#.|..#|##.", "T": "###|.#.|.#.|.#.|.#.", "U": "#.#|#.#|#.#|#.#|.##",
    "V": "#.#|#.#|#.#|#.#|.#.", "W": "#.#|#.#|###|###|#.#", "X": "#.#|#.#|.#.|#.#|#.#",
    "Y": "#.#|#.#|.#.|.#.|.#.", "Z": "###|..#|.#.|#..|###",
    "0": ".#.|#.#|#.#|#.#|.#.", "1": ".#.|##.|.#.|.#.|###", "2": "##.|..#|.#.|#..|###",
    "3": "##.|..#|.#.|..#|##.", "4": "#.#|#.#|###|..#|..#", "5": "###|#..|##.|..#|##.",
    "6": ".##|#..|##.|#.#|.#.", "7": "###|..#|.#.|.#.|.#.", "8": ".#.|#.#|.#.|#.#|.#.",
    "9": ".#.|#.#|.##|..#|##.", ":": "...|.#.|...|.#.|...", ".": "...|...|...|...|.#.",
    "·": "...|...|.#.|...|...", "-": "...|...|###|...|...", "'": ".#.|.#.|...|...|...",
    ",": "...|...|...|.#.|#..", "?": "##.|..#|.#.|...|.#.", " ": "...|...|...|...|...",
}
FONT = {k: v.replace("|", "") for k, v in _GLYPHS.items()}


def text(im, s, x, y, c, scale=1):
    for ch in s.upper():
        for i, v in enumerate(FONT.get(ch, FONT[" "])):
            if v == "#":
                rect(im, x + (i % 3) * scale, y + (i // 3) * scale, scale, scale, c)
        x += 4 * scale
    return x


def text_w(s, scale=1):
    return len(s) * 4 * scale - scale


# --- the mascot ---------------------------------------------------------------
MW, MH = 31, 20  # pill body; the tail hangs below on the left
STATES = ("idle", "listening", "thinking", "happy")
TAIL = [(6, 19), (7, 19), (8, 19), (9, 19), (10, 19), (11, 19), (5, 20), (6, 20), (7, 20), (8, 20), (9, 20),
        (5, 21), (6, 21), (7, 21), (8, 21), (4, 22), (5, 22), (6, 22), (4, 23), (5, 23)]


def _in_pill(x, y, w=MW, h=MH):
    cx, cy = x + 0.5, y + 0.5
    r = h / 2
    if not (0 <= cy <= h):
        return False
    if r <= cx <= w - r:
        return True
    ox = r if cx < r else w - r
    return (cx - ox) ** 2 + (cy - r) ** 2 <= (r + 0.15) ** 2


def mascot(state="idle", t=0, flip=False) -> Image.Image:
    """Sollu at 1x, outlined, on a transparent 37x31 layer. Body top-left at (3,3)."""
    ox, oy = 3, 3
    body = layer(MW + 6, MH + 11)
    for (x, y) in TAIL:
        put(body, ox + x, oy + y, MAR)
    for y in range(MH):
        for x in range(MW):
            if _in_pill(x, y):
                put(body, ox + x, oy + y, MAR if x < 15 else (SEAM if x == 15 else SOFT))
    for (x, y) in [(5, 4), (6, 3), (7, 3), (8, 3), (4, 5), (4, 6)]:
        put(body, ox + x, oy + y, MAR_HI)
    lay = outline(body)

    def f(x, y, c=INK):
        put(lay, ox + x, oy + y, c)

    def eyes(x0, x1, y):
        for ex in (x0, x1):
            for dx in (0, 1):
                for dy in (0, 1):
                    f(ex + dx, y + dy)

    def cheeks():
        for x in (6, 7):
            f(x, 12, CHEEK_L)
        for x in (23, 24):
            f(x, 12, CHEEK_R)

    if state == "idle":
        if t % 24 == 23:  # blink
            for ex in (10, 19):
                f(ex, 9); f(ex + 1, 9)
        else:
            eyes(10, 19, 8)
        f(13, 13); f(14, 14); f(15, 14); f(16, 14); f(17, 13)
    elif state == "listening":
        eyes(10, 19, 6)
        pat = [1, 2, 3, 2, 1]
        for i, bx in enumerate((11, 13, 15, 17, 19)):
            h = max(1, min(4, 1 + round(abs(math.sin((t + i * 1.7) * 0.9)) * 2 + pat[i] * 0.7)))
            for dy in range(-h, h - 1):
                f(bx, 13 + dy)
    elif state == "thinking":
        eyes(11, 20, 7)
        for x in range(14, 18):
            f(x, 13)
    elif state == "happy":
        for ex in (9, 18):
            f(ex, 9); f(ex + 1, 8); f(ex + 2, 8); f(ex + 3, 9)
        for x in range(13, 19):
            f(x, 12)
            f(x, 13, INK if x in (13, 18) else TERRA)
        for x in range(14, 18):
            f(x, 14)
    cheeks()
    return lay.transpose(Image.Transpose.FLIP_LEFT_RIGHT) if flip else lay


def mascot_extras(im, state, t, x, y, flip=False, ink=INK):
    """Bits that float around the mascot. x,y = mascot layer origin in scene coords."""
    if state == "listening":  # lavender sound arcs on the side it listens to
        k = (t // 2) % 3
        for i in range(3):
            c = VINK if i == k else VOICE_DK
            for dy in range(-2 - i, 3 + i):
                dx = 1 + i * 3 - abs(dy) // (2 + i)
                put(im, x + 36 + dx if flip else x - dx, y + 13 + dy, c)
    elif state == "thinking":
        k = (t // 2) % 4
        for i in range(3):
            rect(im, x + 28 + i * 4, y - 1 - i * 2, 2, 2, ink if i < k else LINE_DK)
    elif state == "happy":
        sx, sy = (x + 3, y - 2) if flip else (x + 33, y - 2)
        big = (t // 2) % 2
        for d in range(-1 - big, 2 + big):
            put(im, sx + d, sy, MAR)
            put(im, sx, sy + d, MAR)
        put(im, sx, sy, PAPER)


# --- people -------------------------------------------------------------------
SKIN = hx("C08458")
SKIN_SH = hx("9E6640")
HAIR = hx("3B2A22")
GREY = hx("DCD4C8")
GREY_SH = hx("B3A99B")
PANTS = hx("4B4458")
SAREE_SH = mix(LEAF, INK, 0.3)

DOCTOR = [
    "......hhhhh.......",
    "....hhhhhhhhh.....",
    "...hhhhhhhhhhh....",
    "...hhhhhhhssshh...",
    "...hhhhssssssss...",
    "...hhhssssssssss..",
    "...hhsssssessess..",
    "....hsssssessess..",
    "....hSsssssssssss.",
    "....hSSsssssssss..",
    ".....SSsssskkss...",
    "......SSsssssss...",
    ".......SSsssss....",
    "........ssss......",
    ".....wwwlllwww....",
    "....wwwwwlwwwww...",
    "...wwwwwgwgwwwww..",
    "...wwwwwgwgwwwww..",
    "...wwwwwgwgwwwww..",
    "...wWwwwwgwwwwww..",
    "...wWwwwwgwwwwWw..",
    "...wWwwwwGwwwwWw..",
    "...wWwwwwwwwwwWw..",
    "...wWwwwwwwwwwWw..",
    "...wWwwwwwwwwwWw..",
    "...ssWwwwwwwwwWw..",
    "...ssWwwwwwwwwWw..",
    ".....WwwwwwwwwWw..",
    ".....wwwwwwwwwww..",
    ".....wwwwwwwwwww..",
    "......pppp.pppp...",
    "......pppp.pppp...",
    "......pppp.pppp...",
    "......pppp.pppp...",
    "......pppp.pppp...",
    ".....kkkkk.kkkkkk.",
]
DOC_KEY = {"h": HAIR, "s": SKIN, "S": SKIN_SH, "e": INK, "w": PAPER, "W": LINE_DK, "l": LEAF,
           "g": MUTED, "G": VINK, "p": PANTS, "k": INK}

GRAN = [
    "..........gggg....",
    ".........gGGGGg...",
    "....gggggGggGGg...",
    "...gggggggggggg...",
    "..gggggggggggggg..",
    "..ggssssssgggggg..",
    "..gssssssssggggg..",
    ".ssksskssssgggg...",
    ".skkkkkkkssgggg...",
    ".ssksskssssggg....",
    "..sssssssssss.....",
    "..sssssssssss.....",
    "...ssmmmssss......",
    "....SSSSSSS.......",
    "......sss.........",
    "...bbbbbbbbbb.....",
    "..bbbbbbbbrrrr....",
    "..bbbbbbbrrrrrr...",
    "..bbbbbbrrrrrrrr..",
    "...bbbrrrrrrrrrr..",
    "....rrrrrrrrrrrr..",
    ".....rrrrrrrrrrr..",
    ".....rrrrrrrrrrr..",
    "....rrrrrrrrrrrr..",
    "....rrrrrrrrrrrr..",
    "....rrrrrrrrrRrr..",
    "...rrrrrrrrrrRrr..",
    "...rrrrrrrrrrRrr..",
    "...rrrrrrrrrrRrr..",
    "..rrrrrrrrrrrRrrr.",
    "..rrrrrrrrrrrRrrr.",
    "..rrrrrrrrrrrRrrr.",
    "..rrrrrrrrrrrRrrr.",
    "..yyyyyyyyyyyyyyy.",
    "...kkkk...kkkk....",
]
GRAN_KEY = {"g": GREY, "G": GREY_SH, "s": SKIN, "S": SKIN_SH, "k": INK, "m": hx("8E3B26"),
            "b": TERRA, "r": LEAF, "R": SAREE_SH, "y": MAR}


def doctor(t, talking):
    rows = list(DOCTOR)
    if talking and (t // 2) % 2 == 0:
        rows[10] = ".....SSsssskkks..."
        rows[11] = "......SSssskkss..."
    elif talking:
        rows[10] = ".....SSssssskks..."
    im = pad(sprite(rows, DOC_KEY), r=6)
    if talking and (t // 3) % 2 == 0:  # gesturing forearm, palm up
        rect(im, 16, 18, 3, 3, PAPER)
        rect(im, 18, 15, 3, 3, PAPER)
        rect(im, 20, 13, 2, 2, SKIN)
    else:
        rect(im, 16, 18, 3, 4, PAPER)
        rect(im, 18, 20, 3, 3, PAPER)
        rect(im, 21, 20, 2, 2, SKIN)
    return outline(im)


GRAN_PAD = 7  # extra room on the left for the arm and the phone


def granny(t, talking, smile, glow):
    rows = list(GRAN)
    if talking and (t // 2) % 2 == 0:
        rows[11] = "...smmmsssss......"
        rows[12] = "...smmmsssss......"
    elif smile:
        rows[11] = "..msssmssss......."
        rows[12] = "...mmmmssss......."
    im = pad(sprite(rows, GRAN_KEY), l=GRAN_PAD)
    # forearm raised in front, phone in her hand at chest height
    p = GRAN_PAD
    rect(im, p + 2, 18, 4, 3, TERRA)
    rect(im, p - 1, 15, 4, 4, SKIN)
    rect(im, p - 5, 10, 5, 8, INK)                   # phone body
    rect(im, p - 4, 11, 3, 6, VOICE if glow else MUTED)  # screen
    return outline(im)


# --- props --------------------------------------------------------------------


def slip(w=24, h=18):
    """Prescription slip: perforated top, Rx label, sun and moon dose lines."""
    im = layer(w + 2, h + 2)
    rect(im, 1, 1, w, h, PAPER)
    for x in range(1, w + 1, 2):
        put(im, x, 1, CREAM)
    rect(im, 1, 2, w, 1, LINE)
    text(im, "RX", 3, 4, TERRA)
    rect(im, 11, 6, w - 13, 1, LINE_DK)
    for c, yy, ln in ((MAR, 10, INK), (VINK, 14, MUTED)):
        rect(im, 3, yy - 1, 3, 3, c)
        rect(im, 8, yy, w - 12, 1, ln)
    return outline(im)


def chat_bubble(w, h, fill=PAPER, tail="left"):
    im = layer(w + 4, h + 5)
    rrect(im, 1, 1, w, h, 2, fill, None)
    for i in range(3):
        rect(im, (2 + i) if tail == "left" else (w - 3), h + 1 + i, 3 - i, 1, fill)
    return outline(im)


def moon(im, x, y, c=STAR):
    for yy in range(9):
        for xx in range(9):
            if (xx - 4) ** 2 + (yy - 4) ** 2 <= 18 and not ((xx - 6) ** 2 + (yy - 3) ** 2 <= 11):
                put(im, x + xx, y + yy, c)


def check(im, x, y, c=LEAF):
    for (px, py) in [(0, 3), (1, 4), (2, 5), (3, 4), (4, 3), (5, 2), (6, 1), (7, 0)]:
        rect(im, x + px, y + py, 2, 2, c)


def pill_icon(im, x, y):
    rect(im, x + 1, y, 6, 1, INK)
    rect(im, x, y + 1, 1, 2, INK); rect(im, x + 7, y + 1, 1, 2, INK)
    rect(im, x + 1, y + 3, 6, 1, INK)
    rect(im, x + 1, y + 1, 3, 2, MAR); rect(im, x + 4, y + 1, 3, 2, SOFT)


# --- the banner ---------------------------------------------------------------
W, H = 600, 124   # logical px, written at 2x -> 1200 x 248
GROUND = 100
TICKS = 120
MS = 80
SCALE = 2
RADIUS = 10

DOC_X = 58
SOLLU_HOME = (178, 34)
CALLOUT = (408, 22, 30, 54)        # zoomed phone screen: x, y, w, h
GRAN_X = 466 - GRAN_PAD
SOLLU_VISIT = (356, 50)
WIN = (530, 16, 36, 30)
TABLE_X = 494

CAPTIONS = [
    (0, 34, "1 · THE DOCTOR TALKS · SOLLU LISTENS"),
    (34, 50, "2 · SOLLU WRITES THE PLAN"),
    (50, 80, "3 · IT LANDS ON HER PHONE"),
    (80, 114, "4 · 9 PM · SOLLU CHECKS IN"),
    (114, 120, "1 · THE DOCTOR TALKS · SOLLU LISTENS"),  # lead into the loop
]


def ease(u):
    u = max(0.0, min(1.0, u))
    return u * u * (3 - 2 * u)


def lerp(a, b, u):
    return a + (b - a) * u


def phase(t, a, b):
    return (t - a) / (b - a)


def night_amount(t):
    """0 = day, 1 = night. Stepped in thirds so the GIF palette stays small."""
    if t < 80:
        v = 0.0
    elif t < 86:
        v = ease(phase(t, 80, 86))
    elif t < 110:
        v = 1.0
    else:
        v = 1 - ease(phase(t, 110, 118))
    return round(v * 3) / 3


def background(t, n):
    im = layer(W, H)
    sky = mix(CREAM, NIGHT, n)
    rect(im, 0, 0, W, GROUND, sky)
    rect(im, 0, GROUND, W, H - GROUND, CREAM)
    dot = mix(mix(CREAM, LINE, 0.9), NIGHT_DOT, n)
    for y in range(8, GROUND - 4, 8):
        for x in range(10 + (y // 8 % 2) * 4, W - 8, 8):
            put(im, x, y, dot)
    if n > 0.6:  # stars
        for i, (sx, sy) in enumerate(((60, 12), (210, 20), (262, 8), (318, 30), (180, 60), (520, 70),
                                      (300, 74), (96, 46), (580, 58), (240, 44))):
            if (t // 3 + i) % 4:
                put(im, sx, sy, STAR)
                if i % 3 == 0:
                    for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        put(im, sx + d[0], sy + d[1], mix(STAR, NIGHT, 0.5))
    # floor
    rect(im, 0, GROUND, W, 1, INK)
    for x in range(4, W - 4, 6):
        rect(im, x, GROUND + 3, 3, 1, LINE_DK)
    # clinic plaque (left): green cross
    px, py = 16, 16
    rrect(im, px, py, 15, 15, 2, PAPER)
    rect(im, px + 6, py + 3, 3, 9, LEAF)
    rect(im, px + 3, py + 6, 9, 3, LEAF)
    # home window (right): day or night
    wx, wy, ww, wh = WIN
    rrect(im, wx, wy, ww, wh, 2, mix(SKY_DAY, hx("201A33"), n))
    if n > 0.6:
        moon(im, wx + 21, wy + 3)
    elif n < 0.4:
        rect(im, wx + 4, wy + 19, 10, 3, PAPER)
        rect(im, wx + 6, wy + 17, 5, 2, PAPER)
        rect(im, wx + 22, wy + 4, 5, 5, mix(MAR, PAPER, 0.3))
    rect(im, wx + ww // 2, wy + 1, 1, wh - 2, INK)
    rect(im, wx + 1, wy + wh // 2, ww - 2, 1, INK)
    rect(im, wx - 2, wy + wh, ww + 4, 2, LINE_DK)
    label = "9:00 PM" if n > 0.5 else "10:30 AM"
    text(im, label, wx + ww // 2 - text_w(label) // 2, wy + wh + 5, STAR if n > 0.5 else MUTED)
    # side table with a glass of water and the night tablet strip
    tx = TABLE_X
    tab = layer(24, 22)
    rect(tab, 1, 7, 22, 3, hx("B07B4E"))
    rect(tab, 3, 10, 2, 11, hx("8C5E3A"))
    rect(tab, 19, 10, 2, 11, hx("8C5E3A"))
    rect(tab, 4, 1, 5, 6, SKY_DAY)          # glass
    rect(tab, 4, 3, 5, 4, hx("A9D6E0"))
    rect(tab, 12, 4, 9, 3, PAPER)           # blister strip
    for i in range(3):
        put(tab, 13 + i * 3, 5, MAR if not (t >= 102 and t < 112 and i == 0) else LINE)
    paste(im, outline(tab), tx, GROUND - 21)
    return im


def caption(im, t):
    idx = next(i for i, (a, b, _) in enumerate(CAPTIONS) if a <= t < b)
    s = CAPTIONS[idx][2]
    idx %= 4
    text(im, s, W // 2 - text_w(s, 2) // 2 + 20, GROUND + 9, INK, 2)
    # progress pips, bottom right
    for i in range(4):
        x = W - 46 + i * 9
        rect(im, x, GROUND + 12, 6 if i == idx else 3, 3, MAR if i == idx else LINE_DK)
    # wordmark, bottom left: mini two-tone pill + SOLLU
    pl = layer(14, 9)
    for y in range(7):
        for x in range(12):
            if _in_pill(x, y, 12, 7):
                put(pl, 1 + x, 1 + y, MAR if x < 6 else SOFT)
    paste(im, outline(pl), 11, GROUND + 9)
    text(im, "SOLLU", 28, GROUND + 9, INK, 2)


def callout(im, t, n):
    """The zoomed-in phone screen next to her, linked to the phone in her hand."""
    x, y, w, h = CALLOUT
    # dotted connector from her little phone to the big screen
    hx0, hy0 = GRAN_X + GRAN_PAD - 5, GROUND - 35 + 11
    for k in range(0, 14, 2):
        put(im, x + w + 1 + k * (hx0 - x - w - 1) // 14, y + h - 10 + k * (hy0 - y - h + 10) // 14,
            STAR if n > 0.5 else MUTED)
    rrect(im, x, y, w, h, 3, INK, INK)
    sx, sy, sw, sh = x + 2, y + 4, w - 4, h - 8
    rect(im, sx, sy, sw, sh, CHAT)
    rect(im, x + w // 2 - 3, y + 1, 6, 1, MUTED)
    rect(im, sx, sy, sw, 5, PAPER)
    rect(im, sx + 1, sy + 1, 3, 3, LEAF)
    rect(im, sx + 5, sy + 1, 12, 1, INK)
    rect(im, sx + 5, sy + 3, 8, 1, MUTED)
    clip = layer(sw, sh - 5)
    scroll = int(ease(phase(t, 110, 118)) * 44) if t >= 110 else 0
    shift = 11 if t >= 92 else 0   # older messages slide up for the check-in
    if t >= 60:
        yy = 2 - shift - scroll    # doctor's voice note
        rect(clip, 1, yy, 20, 7, VOICE)
        rect(clip, 2, yy + 2, 2, 3, VINK)
        for i, hh in enumerate((1, 3, 5, 3, 4, 2, 3, 1)):
            rect(clip, 5 + i * 2, yy + 3 - hh // 2, 1, hh, INK if i < 3 else VOICE_DK)
    if t >= 62:
        yy = 11 - shift - scroll   # the plan slip
        rect(clip, 1, yy, 22, 11, PAPER)
        for xx in range(1, 23, 2):
            put(clip, xx, yy, CHAT)
        rect(clip, 2, yy + 3, 2, 2, MAR)
        rect(clip, 6, yy + 3, 12, 1, INK)
        rect(clip, 2, yy + 7, 2, 2, VINK)
        rect(clip, 6, yy + 7, 9, 1, MUTED)
    if t >= 90:
        yy = 14 - scroll           # Sollu's check-in + three tiles
        rect(clip, 1, yy, 22, 7, PAPER)
        rect(clip, 2, yy + 1, 4, 4, MAR)
        rect(clip, 7, yy + 2, 9, 1, INK)
        rect(clip, 7, yy + 4, 6, 1, VINK)
        if t >= 92:
            for i, c in enumerate((LEAF, MAR, TERRA)):
                cc = c if (t < 100 or i == 0) else LINE
                rect(clip, 1 + i * 8, yy + 9, 7, 5, cc)
            rect(clip, 3, yy + 11, 3, 1, PAPER)
            put(clip, 4, yy + 10, PAPER)
    if t >= 100:
        yy = 30 - scroll           # her reply
        rect(clip, sw - 17, yy, 16, 9, SOFT)
        check(clip, sw - 13, yy + 1, LEAF)
    paste(im, clip, sx, sy + 5)
    # day strip under the screen: 3 days on time
    filled = 3 if (104 <= t < 114) else 2
    for i in range(3):
        rect(im, x + 4 + i * 8, y + h + 3, 6, 3, LEAF if i < filled else LINE_DK)


def sound_arcs(im, x, y, t, direction=1):
    k = (t // 2) % 3
    for i in range(3):
        c = VINK if i <= k else VOICE_DK
        r = 3 + i * 3
        for dy in range(-r + 1, r):
            if abs(dy) < r * 0.75:
                put(im, x + direction * int(math.sqrt(r * r - dy * dy)), y + dy, c)


def frame(t):
    n = night_amount(t)
    im = background(t, n)
    ink = STAR if n > 0.5 else INK

    # --- doctor
    doc_talk = 4 <= t < 30
    doc = doctor(t, doc_talk)
    dy = GROUND - doc.height + 1
    paste(im, doc, DOC_X, dy)
    if doc_talk:
        sound_arcs(im, DOC_X + 19, dy + 11, t, 1)
        for i in range(3):  # lavender word chips drifting to Sollu
            age = t - 6 - i * 7
            if 0 <= age < 14:
                u = age / 14
                cx = int(lerp(DOC_X + 34, SOLLU_HOME[0] - 10, u))
                cy = int(lerp(dy + 2, SOLLU_HOME[1] + 10, u) - math.sin(u * math.pi) * 10)
                ch = layer(13, 7)
                rect(ch, 1, 1, 11, 5, VOICE)
                rect(ch, 3, 3, 3, 1, VINK)
                rect(ch, 7, 3, 3, 1, VINK)
                paste(im, outline(ch, VINK), cx, cy)

    # --- patient + phone callout
    callout(im, t, n)
    gran_talk = 94 <= t < 102
    gran_smile = (62 <= t < 80) or (102 <= t < 116)
    g = granny(t, gran_talk, gran_smile, glow=(58 <= t < 72) or (88 <= t < 108))
    gy = GROUND - g.height + 1
    paste(im, g, GRAN_X, gy)
    if gran_talk:
        sound_arcs(im, GRAN_X + GRAN_PAD - 7, gy + 11, t, -1)

    # --- Sollu
    state, (sx, sy) = "idle", SOLLU_HOME
    hop = 0.0
    if 6 <= t < 30:
        state = "listening"
    elif 30 <= t < 40:
        state = "thinking"
    elif 40 <= t < 66:
        state = "happy" if t < 62 else "idle"
    elif 80 <= t < 88:
        u = ease(phase(t, 80, 88))
        sx, sy = lerp(SOLLU_HOME[0], SOLLU_VISIT[0], u), lerp(SOLLU_HOME[1], SOLLU_VISIT[1], u)
        hop = math.sin(u * math.pi) * 16
    elif 88 <= t < 112:
        sx, sy = SOLLU_VISIT
        state = "listening" if 94 <= t < 102 else ("happy" if t >= 102 else "idle")
    elif 112 <= t < 120:
        u = ease(phase(t, 112, 119))
        sx, sy = lerp(SOLLU_VISIT[0], SOLLU_HOME[0], u), lerp(SOLLU_VISIT[1], SOLLU_HOME[1], u)
        hop = math.sin(u * math.pi) * 16
    bob = round(math.sin(t * 2 * math.pi / 12) * 1.5)
    sx, sy = int(sx), int(sy - hop) + bob
    shw = 16 - abs(bob) * 2
    rect(im, sx + 18 - shw // 2, GROUND - 2, shw, 2, mix(LINE_DK, NIGHT, n * 0.5) if n < 0.5 else NIGHT_DOT)
    flip = 84 <= t < 116
    paste(im, mascot(state, t), sx, sy)  # never mirrored: marigold stays on the left
    mascot_extras(im, state, t, sx, sy, flip=flip, ink=ink)

    # --- the slip pops out, turns into a chat bubble and flies to her phone
    if 40 <= t < 60:
        u = ease(phase(t, 40, 45))
        bx = SOLLU_HOME[0] + 6
        by = int(lerp(SOLLU_HOME[1] + 6, SOLLU_HOME[1] - 22, u))
        if t >= 48:
            v = ease(phase(t, 48, 59))
            tx, ty = CALLOUT[0] + 1, CALLOUT[1] + 14
            arc = 26
            for k in range(1, 7):  # dotted trail
                vv = max(0.0, v - k * 0.05)
                put(im, int(lerp(bx + 12, tx + 12, vv)), int(lerp(by + 9, ty + 9, vv) - math.sin(vv * math.pi) * arc),
                    MUTED)
            bx, by = int(lerp(bx, tx, v)), int(lerp(by, ty, v) - math.sin(v * math.pi) * arc)
        if t >= 52:
            b = chat_bubble(22, 12)
            rect(b, 3, 3, 3, 3, MAR)
            rect(b, 8, 4, 11, 1, INK)
            rect(b, 3, 8, 3, 3, VINK)
            rect(b, 8, 9, 9, 1, MUTED)
            paste(im, b, bx, by)
        else:
            paste(im, slip(), bx, by)
            if t < 44:
                for (ddx, ddy) in ((-3, 2), (28, 2), (-2, 16), (27, 16), (12, -3)):
                    put(im, bx + ddx, by + ddy, MAR)

    # --- 9 PM: Sollu asks, she answers, a big tick
    if 89 <= t < 112:
        q = chat_bubble(26, 11, PAPER, tail="right")
        moon(q, 3, 2, VINK)
        pill_icon(q, 13, 4)
        text(q, "?", 23, 4, INK)
        paste(im, q, SOLLU_VISIT[0] + 2, SOLLU_VISIT[1] - 18)
    if 102 <= t < 112:
        u = min(1.0, (t - 101) / 3)
        tick = layer(22, 18)
        rrect(tick, 1, 1, 20, 16, 4, LEAF, None)
        check(tick, 6, 5, PAPER)
        tick = outline(tick, STAR)
        hgt = max(1, int(18 * u))
        tick = tick.crop((0, 18 - hgt, 22, 18))
        paste(im, tick, GRAN_X + GRAN_PAD + 1, gy - 22 + (18 - hgt))

    caption(im, t)
    # clip to the rounded panel and draw its frame
    mask = Image.new("L", (W, H), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, W - 1, H - 1], radius=RADIUS, fill=255)
    final = layer(W, H)
    final.paste(im, (0, 0), mask)
    ImageDraw.Draw(final).rounded_rectangle([0, 0, W - 1, H - 1], radius=RADIUS, outline=INK + (255,), width=1)
    return final


# --- export -------------------------------------------------------------------
KEY = (255, 0, 255)  # stands in for "transparent" in the GIF palette (the panel corners)


def up(im, s):
    return im.resize((im.width * s, im.height * s), Image.Resampling.NEAREST)


def to_gif(frames, path, scale, ms):
    rgb = []
    for f in frames:
        bg = Image.new("RGB", f.size, KEY)
        bg.paste(f, (0, 0), f)
        rgb.append(bg)
    # exact shared palette: the art only uses a few dozen flat colours
    cols = {KEY}
    for f in rgb:
        cols.update(c for _, c in f.getcolors(1 << 16))
    cols = sorted(cols, key=lambda c: c != KEY)
    assert len(cols) <= 256, len(cols)
    pal = Image.new("P", (1, 1))
    flat = [v for c in cols for v in c]
    pal.putpalette(flat + [0] * (768 - len(flat)))
    q = [up(f.quantize(palette=pal, dither=Image.Dither.NONE), scale) for f in rgb]
    q[0].save(path, save_all=True, append_images=q[1:], duration=ms, loop=0,
              transparency=0, disposal=2, optimize=True)
    return len(cols)


def sprite_sheet(path):
    n, cw, ch = 8, 48, 40
    sheet = Image.new("RGBA", (cw * n + 52, ch * len(STATES) + 4), CREAM + (255,))
    for r, st in enumerate(STATES):
        text(sheet, st, 4, r * ch + 18, MUTED)
        for i in range(n):
            t = i * 3 if st != "idle" else (23 if i == 7 else i * 3)
            x, y = 52 + i * cw + 4, r * ch + 6 + round(math.sin(i / n * 2 * math.pi) * 1.5)
            paste(sheet, mascot(st, t), x, y)
            mascot_extras(sheet, st, t, x, y)
    up(sheet, 4).save(path)


def icon(path):
    L = 128
    im = layer(L, L)
    ImageDraw.Draw(im).rounded_rectangle([0, 0, L - 1, L - 1], radius=28, fill=CREAM + (255,))
    m = up(mascot("idle", 0), 3)
    paste(im, m, (L - m.width) // 2 + 2, (L - m.height) // 2 + 6)
    up(im, 4).save(path)


def main():
    frames = [frame(t) for t in range(TICKS)]
    ncol = to_gif(frames, OUT / "banner.gif", SCALE, MS)
    up(frames[0], SCALE).save(OUT / "banner-static.png")
    sprite_sheet(OUT / "sprite-sheet.png")
    icon(OUT / "icon.png")
    if "--frames" in sys.argv:
        d = Path(sys.argv[sys.argv.index("--frames") + 1])
        d.mkdir(parents=True, exist_ok=True)
        for t in (0, 20, 36, 44, 56, 70, 84, 96, 106, 116):
            for name, bgc in (("dark", (13, 17, 23)), ("light", (255, 255, 255))):
                bg = Image.new("RGBA", frames[t].size, bgc + (255,))
                bg.alpha_composite(frames[t])
                up(bg, SCALE).save(d / f"frame-{t:03d}-{name}.png")
    g = OUT / "banner.gif"
    with Image.open(g) as d:
        print(f"banner.gif {d.size[0]}x{d.size[1]} · {d.n_frames} frames · {TICKS * MS / 1000:.1f} s · "
              f"{ncol} colours · {g.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
