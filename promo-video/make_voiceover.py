"""Generate voiceover.mp3 (edge-tts) and segment it into scenes.

This edge-tts build streams audio without WordBoundary events, so timings are
estimated from the measured total duration: each word's weight is its character
length (sentence-final words weigh extra for the pause after punctuation). Scene
starts land on the exact spoken words by cumulative weight, which keeps cuts and
subtitles within ~0.3s of the audio; the CTA scene then holds to the fixed 30s end.
"""
import asyncio
import json
import os

import edge_tts
from moviepy import AudioFileClip

VOICE = "en-US-ChristopherNeural"
RATE = "+22%"

SEGMENTS = [
    {
        "id": "hook",
        "role": "Hook",
        "start_word": "Your",
        "text": "Your fitness journey deserves more than guesswork.",
        "headline_lines": ["YOUR FITNESS.", "DESERVES", "MORE."],
        "kicker": "AI FITTRACK",
        "asset": "ios-icon-1024.png",
    },
    {
        "id": "problem",
        "role": "Problem",
        "start_word": "Scattered",
        "text": "Scattered apps. Forgotten workouts. No real insight into your progress.",
        "headline_lines": ["SCATTERED APPS.", "FORGOTTEN", "WORKOUTS."],
        "kicker": "THE PROBLEM",
        "asset": None,
    },
    {
        "id": "feature_gps",
        "role": "Feature 1 — GPS tracking",
        "start_word": "Track",
        "text": "Track every run and ride with live GPS — route, distance, and pace, saved automatically.",
        "headline_lines": ["EVERY RUN.", "EVERY RIDE.", "RECORDED."],
        "kicker": "01 · GPS TRACKING",
        "asset": "workouts.png",
    },
    {
        "id": "feature_sync",
        "role": "Feature 2 — Health sync",
        "start_word": "Sync",
        "text": "Sync your steps, calories, and weight straight from your phone's health data.",
        "headline_lines": ["STEPS THAT", "SYNC", "THEMSELVES."],
        "kicker": "02 · HEALTH SYNC",
        "asset": "today.png",
    },
    {
        "id": "feature_coach",
        "role": "Feature 3 — AI coach & food scanning",
        "start_word": "Meet",
        "text": "Meet your AI coach that adapts your targets, plus instant food scanning with full nutrition.",
        "headline_lines": ["A COACH THAT", "ADAPTS TO", "YOU."],
        "kicker": "03 · AI COACH",
        "asset": "coach.png",
    },
    {
        "id": "cta",
        "role": "Call to action",
        "start_word": "AI",
        "text": "AI FitTrack. Free to start. Try it today.",
        "headline_lines": ["FIT TRACK"],
        "kicker": "FREE TO START",
        "asset": "ios-icon-1024.png",
    },
]

FULL_TEXT = " ".join(s["text"] for s in SEGMENTS)
TOTAL_DURATION = 30.0


def estimate_word_timings(text: str, total: float):
    tokens = text.split()
    weights = []
    for tok in tokens:
        w = len(tok) + 1
        if tok.endswith((".", ",", "!", "?", "—")):
            w = int(w * 1.7) + 2  # pause after punctuation
        weights.append(w)
    total_w = sum(weights)
    words = []
    t = 0.0
    for tok, w in zip(tokens, weights):
        dur = total * w / total_w
        words.append({"text": tok, "start": round(t, 3), "end": round(t + dur, 3)})
        t += dur
    return words


async def main() -> None:
    here = os.path.dirname(os.path.abspath(__file__))
    mp3_path = os.path.join(here, "voiceover.mp3")
    if os.path.exists(mp3_path):
        os.remove(mp3_path)

    communicate = edge_tts.Communicate(FULL_TEXT, VOICE, rate=RATE)
    await communicate.save(mp3_path)

    with AudioFileClip(mp3_path) as clip:
        vo_end = clip.duration

    words = estimate_word_timings(FULL_TEXT, vo_end)

    scenes = []
    cursor = 0
    starts = []
    for seg in SEGMENTS:
        idx = None
        if seg["id"] == "cta":
            # "AI" also occurs inside feature_coach ("your AI coach"); the CTA is the
            # final segment, so anchor from the tail by its exact word count.
            idx = len(words) - len(seg["text"].split())
        else:
            for i in range(cursor, len(words)):
                if words[i]["text"].strip(".,!?—") == seg["start_word"]:
                    idx = i
                    break
        if idx is None:
            raise SystemExit(f"start word {seg['start_word']!r} for {seg['id']} not found")
        starts.append(words[idx]["start"])
        cursor = idx + 1

    for i, seg in enumerate(SEGMENTS):
        scenes.append({
            "id": seg["id"],
            "role": seg["role"],
            "start": round(starts[i], 3),
            "end": round(starts[i + 1] if i + 1 < len(SEGMENTS) else TOTAL_DURATION, 3),
            "headline_lines": seg["headline_lines"],
            "kicker": seg["kicker"],
            "asset": seg["asset"],
            "voiceover_text": seg["text"],
        })

    storyboard = {
        "title": "AI FitTrack — 30s product promo",
        "width": 1080,
        "height": 1920,
        "fps": 30,
        "duration": TOTAL_DURATION,
        "voice": VOICE,
        "rate": RATE,
        "voiceover_duration": round(vo_end, 3),
        "voiceover_file": "voiceover.mp3",
        "timing_method": "estimated from measured duration (edge-tts build streams no word boundaries)",
        "script": FULL_TEXT,
        "scenes": scenes,
        "word_timings": words,
    }
    out = os.path.join(here, "storyboard.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(storyboard, f, ensure_ascii=False, indent=2)

    print(f"voiceover.mp3 written ({os.path.getsize(mp3_path)} bytes)")
    print(f"words: {len(words)}  voice ends at {vo_end:.2f}s  video total {TOTAL_DURATION}s")
    for s in scenes:
        print(f"  {s['id']:15s} {s['start']:6.2f} -> {s['end']:6.2f}  {s['voiceover_text'][:52]}")


if __name__ == "__main__":
    asyncio.run(main())
