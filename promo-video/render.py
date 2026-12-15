"""Render AI FitTrack promo (landscape v2): Pillow frame compositor in MoviePy.

Layout (1920x1080): split-screen scenes put explanatory text on one side and a large
phone card on the other (alternating sides per feature), so screenshots never fight
the typography. Hook/Problem/CTA are full-width centered compositions. Ken Burns
drift on the phone cards, staggered kinetic headline/body/chip reveals, and
burned-in phrase subtitles anchored in the text zone (never over the phone card).

Usage:
  python render.py --preview   # stills at 2/8/16/27s into preview_frames/
  python render.py             # full render -> final_promo.mp4 (H.264 + AAC, 30fps)
"""
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from moviepy import AudioFileClip, VideoClip

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
W, H = 1920, 1080
M = 90  # side margin

FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_REG = r"C:\Windows\Fonts\segoeui.ttf"

CYAN = (34, 211, 238)
VIOLET = (139, 92, 246)
AMBER = (245, 158, 11)
WHITE = (248, 250, 252)
MUTED = (176, 190, 208)
INK = (8, 12, 24)

with open(os.path.join(HERE, "storyboard.json"), encoding="utf-8") as f:
    SB = json.load(f)
SCENES = SB["scenes"]
WORD_TIMINGS = SB["word_timings"]

_fonts = {}


def font(size: int, bold: bool = True):
    key = (size, bold)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(FONT_BOLD if bold else FONT_REG, size)
    return _fonts[key]


def ease_out_cubic(p: float) -> float:
    p = max(0.0, min(1.0, p))
    return 1 - (1 - p) ** 3


def ease_in_out(p: float) -> float:
    p = max(0.0, min(1.0, p))
    return p * p * (3 - 2 * p)


# ---------------------------------------------------------------- backgrounds
_bg_cache = {}


def background(accent):
    if accent in _bg_cache:
        return _bg_cache[accent]
    top = (7, 11, 22)
    bottom = (11, 19, 34)
    img = Image.new("RGB", (W, H))
    px = img.load()
    for y in range(H):
        f = y / H
        c = tuple(int(top[i] + (bottom[i] - top[i]) * f) for i in range(3))
        draw = ImageDraw.Draw(img)
        draw.line([(0, y), (W, y)], fill=c)
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W - 520, -320, W + 260, 460], fill=accent + (64,))
    gd.ellipse([-360, H - 420, 320, H + 260], fill=VIOLET + (50,))
    glow = glow.filter(ImageFilter.GaussianBlur(110))
    base = img.convert("RGBA")
    base.alpha_composite(glow)
    _bg_cache[accent] = base
    return base


def rounded_mask(w: int, h: int, r: int) -> Image.Image:
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    return m


# ------------------------------------------------------------------- helpers
def text_w(draw, text, fnt, tracking=0):
    if tracking:
        return sum(draw.textlength(c, font=fnt) + tracking for c in text) - tracking
    return draw.textlength(text, font=fnt)


def scene_at(t: float):
    for s in SCENES:
        if s["start"] <= t < s["end"]:
            return s
    return SCENES[-1]


def scene_progress(scene, t: float) -> float:
    span = max(0.001, scene["end"] - scene["start"])
    return max(0.0, min(1.0, (t - scene["start"]) / span))


def subtitle_phrase(scene, t: float):
    words = [w for w in WORD_TIMINGS if scene["start"] - 0.01 <= w["start"] < scene["end"]]
    if not words:
        return scene["voiceover_text"]
    phrases = []
    cur = []
    for w in words:
        cur.append(w["text"])
        if len(cur) >= 5:
            phrases.append(" ".join(cur))
            cur = []
    if cur:
        phrases.append(" ".join(cur))
    acc = 0
    for ph in phrases:
        acc += len(ph.split())
        if t < scene["start"] + (scene["end"] - scene["start"]) * acc / max(1, len(words)):
            return ph
    return phrases[-1]


def draw_subtitle(frame, scene, t, zone_x, zone_w):
    text = subtitle_phrase(scene, t)
    fnt = font(44, bold=False)
    tmp = ImageDraw.Draw(frame)
    max_w = zone_w - 60
    while text_w(tmp, text, fnt) > max_w and fnt.size > 30:
        fnt = font(fnt.size - 4, bold=False)
    tw = text_w(tmp, text, fnt)
    pad_x, pad_y = 28, 16
    bw, bh = int(tw + pad_x * 2), int(fnt.size + pad_y * 2 + 6)
    x0 = int(zone_x + (zone_w - bw) / 2)
    y0 = H - 115 - bh
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.rounded_rectangle([x0, y0, x0 + bw, y0 + bh], radius=26, fill=(2, 6, 17, 195))
    od.text((x0 + (bw - tw) / 2, y0 + pad_y), text, font=fnt, fill=(255, 255, 255, 255))
    frame.alpha_composite(overlay)


def draw_kicker(frame, scene, t, accent, x, align_left=True):
    p = ease_out_cubic((t - scene["start"]) / 0.5)
    if p <= 0:
        return
    fnt = font(38)
    text = scene["kicker"]
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    tw = text_w(od, text, fnt, tracking=9)
    tx = x if align_left else (W - tw) / 2
    # tracked-out kicker
    cx = tx
    y = 140 + int((1 - p) * 18)
    for ch in text:
        od.text((cx, y), ch, font=fnt, fill=accent + (int(255 * p),))
        cx += od.textlength(ch, font=fnt) + 9
    frame.alpha_composite(overlay)


def draw_headline(frame, scene, t, accent, x, y, size=92, align_left=True):
    fnt = font(size)
    local = t - scene["start"]
    lines = scene["headline_lines"]
    lh = int(size * 1.16)
    for i, line in enumerate(lines):
        p = ease_out_cubic((local - i * 0.14) / 0.55)
        if p <= 0:
            continue
        dy = int((1 - p) * 42)
        alpha = int(255 * p)
        color = accent if line == lines[-1] else WHITE
        overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)
        tx = x if align_left else (W - text_w(od, line, fnt)) / 2
        od.text((tx, y + i * lh + dy), line, font=fnt, fill=color + (alpha,))
        frame.alpha_composite(overlay)
    return y + len(lines) * lh


def draw_body(frame, scene, t, x, y, size=42, align_left=True):
    fnt = font(size, bold=False)
    local = t - scene["start"]
    lh = int(size * 1.35)
    for i, line in enumerate(scene["body_lines"]):
        p = ease_out_cubic((local - 0.45 - i * 0.1) / 0.5)
        if p <= 0:
            continue
        dy = int((1 - p) * 30)
        overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)
        tx = x if align_left else (W - text_w(od, line, fnt)) / 2
        od.text((tx, y + i * lh + dy), line, font=fnt, fill=MUTED + (int(255 * p),))
        frame.alpha_composite(overlay)
    return y + len(scene["body_lines"]) * lh


def draw_chips(frame, scene, t, accent, x, y, max_w):
    chips = scene.get("chips") or []
    if not chips:
        return y
    fnt = font(34)
    local = t - scene["start"]
    # flow-wrap chips into rows
    rows = []
    row = []
    row_w = 0
    tmp = ImageDraw.Draw(frame)
    for chip in chips:
        cw = int(text_w(tmp, chip, fnt) + 56)
        if row and row_w + 16 + cw > max_w:
            rows.append(row)
            row, row_w = [], 0
        row.append((chip, cw))
        row_w += cw + (16 if row_w else 0)
    if row:
        rows.append(row)
    cy = y
    idx = 0
    for r in rows:
        cx = x
        for chip, cw in r:
            p = ease_out_cubic((local - 0.85 - idx * 0.12) / 0.45)
            idx += 1
            if p > 0:
                alpha = int(255 * p)
                overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
                od = ImageDraw.Draw(overlay)
                od.rounded_rectangle([cx, cy, cx + cw, cy + 64], radius=32,
                                     outline=accent + (alpha,), width=3)
                od.text((cx + 28, cy + 13), chip, font=fnt, fill=WHITE + (alpha,))
                frame.alpha_composite(overlay)
            cx += cw + 16
        cy += 84
    return cy


def paste_card(frame, scene, t, accent):
    asset = scene.get("asset")
    if not asset or asset.endswith("ios-icon-1024.png"):
        return
    src = Image.open(os.path.join(ASSETS, asset)).convert("RGB")
    card_w, card_h = 452, 1004
    center_x = 1470 if scene["side"] == "right" else 450
    card_x = center_x - card_w // 2
    card_y = 38
    p = scene_progress(scene, t)
    entrance = ease_out_cubic((t - scene["start"]) / 0.7)
    # Fit-inside (never crop UI text at the edges): scale to fit the card, fill any
    # letterbox with the screenshot's own corner colour, gentle zoom + vertical drift.
    zoom = 1.0 + 0.04 * ease_in_out(p)
    scale = min(card_w / src.width, card_h / src.height) * zoom
    sw, sh = int(src.width * scale), int(src.height * scale)
    scaled = src.resize((sw, sh), Image.LANCZOS)
    canvas = Image.new("RGB", (card_w, card_h), scaled.getpixel((2, 2)))
    pan_y = int((ease_in_out(p) - 0.5) * 48)
    canvas.paste(scaled, (max(0, (card_w - sw) // 2), max(0, (card_h - sh) // 2) + pan_y))
    cropped = canvas
    if entrance < 1.0:
        k = 0.94 + 0.06 * entrance
        nw, nh = int(card_w * k), int(card_h * k)
        cropped = cropped.resize((nw, nh), Image.LANCZOS)
    else:
        nw, nh = card_w, card_h
    rad = int(44 * nw / card_w)
    mask = rounded_mask(nw, nh, rad)
    cx = card_x + (card_w - nw) // 2
    cy = card_y + (card_h - nh) // 2 + int((1 - entrance) * 24)
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [cx, cy + 20, cx + nw, cy + nh + 20], radius=rad, fill=(0, 0, 0, 130))
    shadow = shadow.filter(ImageFilter.GaussianBlur(26))
    frame.alpha_composite(shadow)
    frame.paste(cropped.convert("RGBA"), (cx, cy), mask)
    border = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle(
        [cx, cy, cx + nw - 1, cy + nh - 1], radius=rad, outline=accent + (210,), width=4)
    frame.alpha_composite(border)


def paste_icon(frame, t, scene, cx, cy, size):
    src = Image.open(os.path.join(ASSETS, "ios-icon-1024.png")).convert("RGB")
    gray = src.convert("L")
    bbox = gray.point(lambda v: 255 if v < 200 else 0).getbbox()
    if bbox:
        pad = 6
        bbox = (max(0, bbox[0] - pad), max(0, bbox[1] - pad),
                min(src.width, bbox[2] + pad), min(src.height, bbox[3] + pad))
        src = src.crop(bbox)
    p = ease_out_cubic((t - scene["start"]) / 0.7)
    s = size * (0.75 + 0.25 * p)
    nw = int(s)
    icon = src.resize((nw, nw), Image.LANCZOS)
    mask = rounded_mask(nw, nw, int(nw * 0.22))
    frame.paste(icon.convert("RGBA"), (int(cx - nw / 2), int(cy - nw / 2)), mask)


ACCENTS = {
    "hook": CYAN,
    "problem": AMBER,
    "feature_gps": CYAN,
    "feature_sync": VIOLET,
    "feature_food": VIOLET,
    "feature_coach": CYAN,
    "feature_progress": CYAN,
    "cta": CYAN,
}


def text_zone(scene):
    """(x, width) of the text column for split scenes; centered handled separately."""
    if scene["side"] == "right":
        return M, 920
    return 950, 920


def make_frame(t: float):
    scene = scene_at(t)
    accent = ACCENTS.get(scene["id"], CYAN)
    frame = background(accent).copy()
    sid = scene["id"]

    if sid == "hook":
        draw_kicker(frame, scene, t, accent, 0, align_left=False)
        paste_icon(frame, t, scene, W // 2, 365, 300)
        y = draw_headline(frame, scene, t, accent, 0, 540, size=100, align_left=False)
        draw_body(frame, scene, t, 0, y + 36, size=44, align_left=False)
        draw_subtitle(frame, scene, t, (W - 1000) // 2, 1000)
    elif sid == "problem":
        draw_kicker(frame, scene, t, accent, M)
        y = draw_headline(frame, scene, t, accent, M, 215, size=104)
        y = draw_body(frame, scene, t, M, y + 30)
        draw_chips(frame, scene, t, accent, M, y + 44, 1500)
        draw_subtitle(frame, scene, t, M, 1000)
    elif sid == "cta":
        paste_icon(frame, t, scene, W // 2, 300, 300)
        y = draw_headline(frame, scene, t, accent, 0, 520, size=128, align_left=False)
        p = ease_out_cubic((t - scene["start"] - 0.5) / 0.6)
        if p > 0:
            alpha = int(255 * p)
            overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            od = ImageDraw.Draw(overlay)
            chip = "FREE TO START"
            cf = font(36)
            cw = int(text_w(od, chip, cf) + 64)
            url = "fitness-tracker-sepia-nine.vercel.app"
            uf = font(38)
            uw = int(text_w(od, url, uf) + 64)
            total = cw + 24 + uw
            x0 = (W - total) // 2
            cy = y + 60
            tmp = ImageDraw.Draw(frame)
            od.rounded_rectangle([x0, cy, x0 + cw, cy + 80], radius=40, fill=VIOLET + (alpha,))
            od.text((x0 + 32, cy + 20), chip, font=cf, fill=(255, 255, 255, alpha))
            od.rounded_rectangle([x0 + cw + 24, cy, x0 + total, cy + 80], radius=40,
                                 fill=CYAN + (alpha,))
            od.text((x0 + cw + 24 + 32, cy + 20), url, font=uf, fill=INK + (alpha,))
            frame.alpha_composite(overlay)
        draw_body(frame, scene, t, 0, y + 190, size=42, align_left=False)
        draw_subtitle(frame, scene, t, (W - 1000) // 2, 1000)
    else:
        zx, zw = text_zone(scene)
        draw_kicker(frame, scene, t, accent, zx)
        y = draw_headline(frame, scene, t, accent, zx, 210, size=92)
        y = draw_body(frame, scene, t, zx, y + 28)
        draw_chips(frame, scene, t, accent, zx, y + 40, zw)
        paste_card(frame, scene, t, accent)
        draw_subtitle(frame, scene, t, zx, zw)

    if t < 0.4:  # fade in from black
        a = int(220 * (1 - t / 0.4))
        frame.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, a)))
    if t > SB["duration"] - 0.65:  # graceful fade to black at the very end
        a = int(255 * min(1.0, (t - (SB["duration"] - 0.65)) / 0.6))
        frame.alpha_composite(Image.new("RGBA", (W, H), (0, 0, 0, a)))

    return np.asarray(frame.convert("RGB"))


def main():
    preview = "--preview" in sys.argv
    clip = VideoClip(make_frame, duration=SB["duration"])
    if preview:
        outdir = os.path.join(HERE, "preview_frames")
        os.makedirs(outdir, exist_ok=True)
        for t in (3, 12, 28, 44, 56):
            frame = Image.fromarray(clip.get_frame(float(t)))
            path = os.path.join(outdir, f"frame_{t}s.png")
            frame.save(path)
            print("preview:", path, frame.size)
        return
    clip = clip.with_audio(AudioFileClip(os.path.join(HERE, "voiceover.mp3")))
    out = os.path.join(HERE, "final_promo.mp4")
    clip.write_videofile(
        out, fps=SB["fps"], codec="libx264", audio_codec="aac",
        bitrate="12000k", preset="medium", logger=None,
    )
    print("rendered:", out)


if __name__ == "__main__":
    main()
