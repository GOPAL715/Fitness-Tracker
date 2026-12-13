-- V23: filmed exercise demos where openly-licensed footage genuinely matches.
--
-- V22's synthesized loops (built from Free Exercise DB photo pairs) remain the
-- default. For seven exercises, real filmed demos exist on Wikimedia Commons
-- with matching movement and equipment; those replace the synthesized loop.
-- Every candidate below was downloaded and frame-checked on 2026-12-13 to
-- confirm it actually performs the catalogued exercise; rejected near-misses
-- (Smith-machine bench press, sumo deadlift, CGI mannequin deadlift, burdensome
-- 11MB burpee tutorial with an end-card, low-res CDC machine clips with overlay
-- arrows) were not catalogued.
--
-- Filmed sources (all clip durations short demo loops unless noted):
--   * FitnessScape demonstration series (CC BY 3.0, silent studio loops):
--     Bench press, Pull-ups, Deadlift, Shoulder press (standing barbell -
--     catalogued here as Overhead Press), Bent-over row.
--   * "Barbell back squat exercise demonstration" by Your Move (CC BY-SA 4.0),
--     portrait studio clip showing full repetitions.
--   * Push-Up: derivative of Taco fleur's "Interval Push-ups" (CC BY-SA 4.0,
--     Wikimedia Commons): trimmed to the continuous-repetition segment
--     (5s-21s of the original) and re-encoded; served from the same vendored
--     /exercises/push-up.webm path (file replaced, URL unchanged), with stills
--     regenerated from it.
--
-- Row's equipment is corrected Dumbbell -> Barbell to match both the filmed
-- bent-over row and the canonical exercise its instructions describe; the
-- dumbbell variant remains covered by the separate Dumbbell Row entry.
--
-- Kept as V22 synthesized animations (no matching open filmed demo found):
-- Running, Lunge, Plank, Burpee (filmed version carries an end-card and is
-- 11 MB; the synthesized sequence is cleaner), Mountain Climber, Glute Bridge,
-- Lateral Raise, Biceps Curl, Triceps Kickback, Leg Curl, Leg Press,
-- Dumbbell Row, Calf Raise, Face Pull, Hip Flexor Stretch, World's Greatest
-- Stretch.

UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/d/df/Bench_press_-_exercise_demonstration_video.webm' WHERE id = 'e0000000-0000-0000-0000-000000000001';
UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/b/b6/Barbell_back_squat_exercise_demonstration.webm' WHERE id = 'e0000000-0000-0000-0000-000000000002';
UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/1/15/Pull-ups_-_exercise_demonstration_video.webm' WHERE id = 'e0000000-0000-0000-0000-000000000005';
UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/6/62/Deadlift_-_exercise_demonstration_video.webm' WHERE id = 'e0000000-0000-0000-0000-000000000006';
UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/6/69/Shoulder_press_-_exercise_demonstration_video.webm' WHERE id = 'e0000000-0000-0000-0000-000000000007';
UPDATE exercises SET video_url = 'https://upload.wikimedia.org/wikipedia/commons/b/b2/Bent-over_row_-_exercise_demonstration_video.webm', equipment = 'Barbell' WHERE id = 'e0000000-0000-0000-0000-000000000008';
