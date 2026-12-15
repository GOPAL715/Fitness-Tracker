"""Render AI FitTrack promo: Pillow frame compositor inside a MoviePy VideoClip.

make_frame(t) draws the whole 1080x1920 frame (gradient background, Ken Burns phone
card, kinetic headline, burned-in phrase subtitles) so layout is fully deterministic.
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
W, H = 1080, 1920

FONT_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_REG = r"C:\Windows\Fonts\segoeui.ttf"

CYAN = (34, 211, 238)
VIOLET = (139, 92, 246)
AMBER = (245, 158, 11)
WHITE = (248, 250, 252)
MUTED = (148, 163, 184)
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
        for x in range(0, W, 4):
            for dx in range(4):
                if x + dx < W:
                    px[x + dx, y] = c
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([W - 420, -260, W + 260, 420], fill=accent + (70,))
    gd.ellipse([-320, H - 480, 360, H + 200], fill=VIOLET + (55,))
    glow = glow.filter(ImageFilter.GaussianBlur(90))
    base = img.convert("RGBA")
    base.alpha_composite(glow)
    _bg_cache[accent] = base
    return base


def rounded_mask(w: int, h: int, r: int) -> Image.Image:
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, w - 1, h - 1], radius=r, fill=255)
    return m


# ------------------------------------------------------------------- helpers
def draw_tracked(draw, xy, text, fnt, fill, tracking=8):
    x, y = xy
    for ch in text:
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + tracking
    return x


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
    """Current subtitle phrase (<=5 words) from estimated word timings."""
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
    # phrase window by cumulative word count share
    idx = 0
    acc = 0
    for ph in phrases:
        n = len(ph.split())
        acc += n
        if t < scene["start"] + (scene["end"] - scene["start"]) * acc / max(1, len(words)):
            return ph
        idx += 1
    return phrases[-1]


def draw_subtitle(frame, scene, t):
    text = subtitle_phrase(scene, t)
    fnt = font(46, bold=False)
    tmp = ImageDraw.Draw(frame)
    while text_w(tmp, text, fnt) > 880 and fnt.size > 30:
        fnt = font(fnt.size - 4, bold=False)
    tw = text_w(tmp, text, fnt)
    pad_x, pad_y = 30, 18
    bw, bh = int(tw + pad_x * 2), int(fnt.size + pad_y * 2 + 8)
    x0 = (W - bw) // 2
    y0 = H - 150 - bh
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.rounded_rectangle([x0, y0, x0 + bw, y0 + bh], radius=28, fill=(2, 6, 17, 190))
    od.text(((W - tw) / 2, y0 + pad_y), text, font=fnt, fill=(255, 255, 255, 255))
    frame.alpha_composite(overlay)


def draw_headline(frame, scene, t, accent, y=230, size=98, align="center"):
    fnt = font(size)
    local = t - scene["start"]
    lines = scene["headline_lines"]
    lh = int(size * 1.18)
    for i, line in enumerate(lines):
        p = ease_out_cubic((local - i * 0.16) / 0.55)
        if p <= 0:
            continue
        dy = int((1 - p) * 46)
        alpha = int(255 * p)
        color = accent if line == lines[-1] else WHITE
        overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        od = ImageDraw.Draw(overlay)
        if align == "center":
            x = (W - text_w(od, line, fnt)) / 2
        else:
            x = 90
        od.text((x, y + i * lh + dy), line, font=fnt, fill=color + (alpha,))
        frame.alpha_composite(overlay)


def draw_kicker(frame, scene, t, accent):
    p = ease_out_cubic((t - scene["start"]) / 0.5)
    if p <= 0:
        return
    fnt = font(40)
    text = scene["kicker"]
    overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    tw = text_w(od, text, fnt, tracking=10)
    x = (W - tw) / 2
    od.text((x, 150 + int((1 - p) * 20)), text, font=fnt, fill=accent + (int(255 * p),))
    frame.alpha_composite(overlay)


def paste_card(frame, scene, t, accent):
    """Phone screenshot card with entrance scale + Ken Burns drift."""
    asset = scene.get("asset")
    if not asset or asset.endswith("ios-icon-1024.png"):
        return
    src = Image.open(os.path.join(ASSETS, asset)).convert("RGB")
    card_w, card_h = 760, 1280
    card_x = (W - card_w) // 2
    card_y = 600
    p = scene_progress(scene, t)
    entrance = ease_out_cubic((t - scene["start"]) / 0.7)
    # cover-scale source, gentle zoom, vertical drift
    zoom = 1.0 + 0.07 * ease_in_out(p)
    sw = int(src.width * max(card_w / src.width, card_h / src.height) * zoom)
    sh = int(src.height * max(card_w / src.width, card_h / src.height) * zoom)
    scaled = src.resize((sw, sh), Image.LANCZOS)
    y_off = int((sh - card_h) * ease_in_out(p) * 0.85)
    x_off = max(0, (sw - card_w) // 2)
    cropped = scaled.crop((x_off, y_off, x_off + card_w, y_off + card_h))
    if entrance < 1.0:
        nw, nh = int(card_w * (0.92 + 0.08 * entrance)), int(card_h * (0.92 + 0.08 * entrance))
        cropped = cropped.resize((nw, nh), Image.LANCZOS)
    else:
        nw, nh = card_w, card_h
    mask = rounded_mask(nw, nh, int(52 * nw / card_w)).convert("L")
    cx = card_x + (card_w - nw) // 2
    cy = card_y + (card_h - nh) // 2
    # shadow
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [cx, cy + 22, cx + nw, cy + nh + 22], radius=int(52 * nw / card_w), fill=(0, 0, 0, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(24))
    frame.alpha_composite(shadow)
    frame.paste(cropped.convert("RGBA"), (cx, cy), mask)
    # border
    border = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle(
        [cx, cy, cx + nw - 1, cy + nh - 1], radius=int(52 * nw / card_w),
        outline=accent + (200,), width=5)
    frame.alpha_composite(border)


def paste_icon(frame, t, scene, cx, cy, size):
    src = Image.open(os.path.join(ASSETS, "ios-icon-1024.png")).convert("RGB")
    # Trim the white padding baked into the icon export so only the artwork shows.
    gray = src.convert("L")
    bbox = gray.point(lambda v: 255 if v < 200 else 0).getbbox()
    if bbox:
        pad = 6
        bbox = (max(0, bbox[0] - pad), max(0, bbox[1] - pad),
                min(src.width, bbox[2] + pad), min(src.height, bbox[3] + pad))
        src = src.crop(bbox)
    p = ease_out_cubic((t - scene["start"]) / 0.7)
    # slight overshoot (spring-like) via ease on scale
    s = size * (0.7 + 0.3 * p)
    nw = int(s)
    icon = src.resize((nw, nw), Image.LANCZOS)
    mask = rounded_mask(nw, nw, int(nw * 0.22))
    frame.paste(icon.convert("RGBA"), (int(cx - nw / 2), int(cy - nw / 2)), mask)


ACCENTS = {
    "hook": CYAN,
    "problem": AMBER,
    "feature_gps": CYAN,
    "feature_sync": VIOLET,
    "feature_coach": CYAN,
    "cta": CYAN,
}


def make_frame(t: float):
    scene = scene_at(t)
    accent = ACCENTS.get(scene["id"], CYAN)
    frame = background(accent).copy()
    sid = scene["id"]

    if sid == "hook":
        paste_icon(frame, t, scene, W // 2, 620, 520)
        draw_kicker(frame, scene, t, accent)
        draw_headline(frame, scene, t, accent, y=980, size=112)
    elif sid == "problem":
        draw_kicker(frame, scene, t, accent)
        draw_headline(frame, scene, t, accent, y=640, size=118, align="left")
    elif sid == "cta":
        paste_icon(frame, t, scene, W // 2, 560, 460)
        draw_headline(frame, scene, t, accent, y=880, size=148)
        p = ease_out_cubic((t - scene["start"] - 0.5) / 0.6)
        if p > 0:
            alpha = int(255 * p)
            overlay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            od = ImageDraw.Draw(overlay)
            # FREE chip
            chip = "FREE TO START"
            cf = font(38)
            cw = int(text_w(od, chip, cf) + 64)
            cx0 = (W - cw) // 2
            od.rounded_rectangle([cx0, 1160, cx0 + cw, 1244], radius=42, fill=VIOLET + (alpha,))
            od.text(((W - text_w(od, chip, cf)) / 2, 1180), chip, font=cf, fill=(255, 255, 255, alpha))
            # URL pill
            url = "fitness-tracker-sepia-nine.vercel.app"
            uf = font(40)
            uw = int(text_w(od, url, uf) + 72)
            ux0 = (W - uw) // 2
            od.rounded_rectangle([ux0, 1300, ux0 + uw, 1396], radius=48, fill=CYAN + (alpha,))
            od.text(((W - text_w(od, url, uf)) / 2, 1324), url, font=uf, fill=INK + (alpha,))
            frame.alpha_composite(overlay)
    else:
        draw_kicker(frame, scene, t, accent)
        draw_headline(frame, scene, t, accent, y=230, size=98)
        paste_card(frame, scene, t, accent)

    draw_subtitle(frame, scene, t)

    if t > 29.35:  # graceful fade to black at the very end
        a = int(255 * min(1.0, (t - 29.35) / 0.6))
        fade = Image.new("RGBA", (W, H), (0, 0, 0, a))
        frame.alpha_composite(fade)

    return np.asarray(frame.convert("RGB"))


def main():
    preview = "--preview" in sys.argv
    clip = VideoClip(make_frame, duration=SB["duration"])
    if preview:
        outdir = os.path.join(HERE, "preview_frames")
        os.makedirs(outdir, exist_ok=True)
        for t in (2, 8, 16, 27):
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
