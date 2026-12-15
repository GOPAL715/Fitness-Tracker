"""Generate voiceover.mp3 (edge-tts, en-IN-NeerjaNeural) and storyboard.json.

Landscape v3 (~60s): explanatory narration covering every headline feature, each in
its own scene with matching on-screen body copy and chips. Timings are estimated
from the measured total duration (this edge-tts build streams no word boundaries):
word weights are character lengths, sentence-final words weigh extra for pauses.
Scene cuts land on the exact spoken words by cumulative weight; the CTA scene
holds to the fixed 60s end.
"""
import asyncio
import json
import os

import edge_tts
from moviepy import AudioFileClip

VOICE = "en-IN-NeerjaNeural"
RATE = "+18%"

SEGMENTS = [
    {
        "id": "hook",
        "role": "Hook",
        "start_word": "This",
        "text": "This is AI FitTrack — your complete fitness companion in one simple app.",
        "kicker": "AI FITTRACK",
        "headline_lines": ["YOUR FITNESS.", "DESERVES MORE."],
        "body_lines": ["Workouts · Nutrition · Recovery — all in one place."],
        "chips": [],
        "asset": "ios-icon-1024.png",
        "side": "center",
    },
    {
        "id": "problem",
        "role": "Problem",
        "start_word": "No",
        "text": "No more juggling five apps, or guessing whether you are actually improving.",
        "kicker": "THE PROBLEM",
        "headline_lines": ["TOO MANY APPS.", "NOT ENOUGH", "INSIGHT."],
        "body_lines": ["Workouts in one app, food in another,", "steps somewhere else entirely."],
        "chips": ["LOST WORKOUTS", "GUESSWORK", "NO PROGRESS VIEW"],
        "asset": None,
        "side": "center",
    },
    {
        "id": "feature_gps",
        "role": "Feature 1 — GPS tracking",
        "start_word": "Record",
        "text": "Record outdoor workouts with live GPS. Route, distance, and pace are saved automatically to your training history.",
        "kicker": "01 · GPS TRACKING",
        "headline_lines": ["EVERY RUN.", "EVERY RIDE.", "RECORDED."],
        "body_lines": ["Live GPS for runs, rides and hikes —", "route, distance and pace, saved", "automatically to your history."],
        "chips": ["LIVE GPS ROUTE", "DISTANCE", "PACE"],
        "asset": "workouts.png",
        "side": "right",
    },
    {
        "id": "feature_sync",
        "role": "Feature 2 — Health sync",
        "start_word": "Steps",
        "text": "Steps, active calories, weight, and body fat sync automatically from Health Connect or Apple Health — no manual logging.",
        "kicker": "02 · HEALTH SYNC",
        "headline_lines": ["STEPS THAT", "SYNC", "THEMSELVES."],
        "body_lines": ["Steps, calories, weight and body fat", "sync from Health Connect and", "Apple Health. No manual logging."],
        "chips": ["STEPS", "CALORIES", "WEIGHT", "BODY FAT"],
        "asset": "today.png",
        "side": "left",
    },
    {
        "id": "feature_food",
        "role": "Feature 3 — Food scanning & nutrition",
        "start_word": "Snap",
        "text": "Snap a photo of any meal. Instant scanning reveals calories, macros, and micronutrients from a database of three thousand foods.",
        "kicker": "03 · FOOD SCANNING",
        "headline_lines": ["SCAN. KNOW.", "EAT SMARTER."],
        "body_lines": ["Snap any meal for instant calories,", "macros and micronutrients —", "from 3,000+ foods."],
        "chips": ["FOOD SCAN", "MACROS", "MICRONUTRIENTS"],
        "asset": "nutrition.png",
        "side": "right",
    },
    {
        "id": "feature_coach",
        "role": "Feature 4 — AI coach & adaptive targets",
        "start_word": "Your",
        "text": "Your AI coach studies your last twenty-eight days and adapts your targets — explaining every change it suggests.",
        "kicker": "04 · AI COACH",
        "headline_lines": ["A COACH THAT", "ADAPTS TO", "YOU."],
        "body_lines": ["Targets adapt to your last 28 days.", "Calories, protein, workouts and steps —", "explained before you apply."],
        "chips": ["AI COACH", "ADAPTIVE TARGETS"],
        "asset": "coach.png",
        "side": "left",
    },
    {
        "id": "feature_progress",
        "role": "Feature 5 — Progress, reminders & calendar",
        "start_word": "Readiness",
        "text": "Readiness, sleep, steps, and personal records in clear charts — plus smart reminders and a calendar feed to keep you on track.",
        "kicker": "05 · PROGRESS & REMINDERS",
        "headline_lines": ["SEE YOUR", "PROGRESS."],
        "body_lines": ["Readiness, sleep, steps and records", "in clear charts — plus smart reminders", "and a calendar feed."],
        "chips": ["TRENDS", "PERSONAL RECORDS", "REMINDERS"],
        "asset": "progress.png",
        "side": "right",
    },
    {
        "id": "cta",
        "role": "Call to action",
        "start_word": "AI",
        "text": "AI FitTrack. Free to start, private by design. Try it today.",
        "kicker": "FREE TO START",
        "headline_lines": ["FIT TRACK"],
        "body_lines": [],
        "chips": [],
        "asset": "ios-icon-1024.png",
        "side": "center",
    },
]

FULL_TEXT = " ".join(s["text"] for s in SEGMENTS)
TOTAL_DURATION = 60.0


def estimate_word_timings(text: str, total: float):
    tokens = text.split()
    weights = []
    for tok in tokens:
        w = len(tok) + 1
        if tok.endswith((".", ",", "!", "?", "—")):
            w = int(w * 1.7) + 2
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
            "kicker": seg["kicker"],
            "headline_lines": seg["headline_lines"],
            "body_lines": seg["body_lines"],
            "chips": seg["chips"],
            "asset": seg["asset"],
            "side": seg["side"],
            "voiceover_text": seg["text"],
        })

    storyboard = {
        "title": "AI FitTrack — 60s product promo (landscape v3, Indian English VO)",
        "width": 1920,
        "height": 1080,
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
        print(f"  {s['id']:18s} {s['start']:6.2f} -> {s['end']:6.2f}  {s['voiceover_text'][:52]}")


if __name__ == "__main__":
    asyncio.run(main())
