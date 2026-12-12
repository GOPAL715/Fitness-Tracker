-- V22: replace V21's static demo photos with looping animations.
--
-- V21 catalogued stills (start-position frames). The library's Demo section is
-- meant to show the movement, so every exercise now points at a looping WebM
-- animation built for FitTrack and vendored under public/exercises/ in the
-- frontend bundle (same-origin, no hotlink dependency):
--
--   * 22 exercises: animated from Free Exercise DB's own demo photo pairs
--     (0.jpg start position, 1.jpg end position; Unlicense/public domain,
--     pinned commit c8b21064cd8f2f36263125e21edb98eab00286b6 - the same source
--     V21 used). Each animation holds the start position, crossfades to the
--     end position, holds, and crossfades back (40 frames at 20fps, VP9).
--     The exercise and equipment shown are exactly the catalogued ones,
--     because the frames are that entry's own demo photos.
--   * Burpee: animated from the Wikimedia Commons sequence by Taco fleur
--     (CC BY-SA 4.0): frames 2 (Squat), 3 (Hands Grounded), 5 (Thrust),
--     7 (Land), 8 (Come Upright), crossfaded ping-pong. Free Exercise DB's
--     Burpees entry has no photo, which is why V21 already sourced this one
--     from Commons; attribution is rendered in ExerciseLibraryView.
--
-- Generated 2026-12-12; regeneration is a scripted encode from the pinned
-- sources above, never a hand edit of the media files.

UPDATE exercises SET video_url = '/exercises/barbell-bench-press.webm' WHERE id = 'e0000000-0000-0000-0000-000000000001';
UPDATE exercises SET video_url = '/exercises/squat.webm' WHERE id = 'e0000000-0000-0000-0000-000000000002';
UPDATE exercises SET video_url = '/exercises/push-up.webm' WHERE id = 'e0000000-0000-0000-0000-000000000003';
UPDATE exercises SET video_url = '/exercises/running.webm' WHERE id = 'e0000000-0000-0000-0000-000000000004';
UPDATE exercises SET video_url = '/exercises/pull-up.webm' WHERE id = 'e0000000-0000-0000-0000-000000000005';
UPDATE exercises SET video_url = '/exercises/deadlift.webm' WHERE id = 'e0000000-0000-0000-0000-000000000006';
UPDATE exercises SET video_url = '/exercises/overhead-press.webm' WHERE id = 'e0000000-0000-0000-0000-000000000007';
UPDATE exercises SET video_url = '/exercises/row.webm' WHERE id = 'e0000000-0000-0000-0000-000000000008';
UPDATE exercises SET video_url = '/exercises/lunge.webm' WHERE id = 'e0000000-0000-0000-0000-000000000009';
UPDATE exercises SET video_url = '/exercises/plank.webm' WHERE id = 'e0000000-0000-0000-0000-000000000010';
UPDATE exercises SET video_url = '/exercises/burpee.webm' WHERE id = 'e0000000-0000-0000-0000-000000000011';
UPDATE exercises SET video_url = '/exercises/mountain-climber.webm' WHERE id = 'e0000000-0000-0000-0000-000000000012';
UPDATE exercises SET video_url = '/exercises/glute-bridge.webm' WHERE id = 'e0000000-0000-0000-0000-000000000013';
UPDATE exercises SET video_url = '/exercises/lateral-raise.webm' WHERE id = 'e0000000-0000-0000-0000-000000000014';
UPDATE exercises SET video_url = '/exercises/biceps-curl.webm' WHERE id = 'e0000000-0000-0000-0000-000000000015';
UPDATE exercises SET video_url = '/exercises/triceps-kickback.webm' WHERE id = 'e0000000-0000-0000-0000-000000000016';
UPDATE exercises SET video_url = '/exercises/leg-curl.webm' WHERE id = 'e0000000-0000-0000-0000-000000000017';
UPDATE exercises SET video_url = '/exercises/leg-press.webm' WHERE id = 'e0000000-0000-0000-0000-000000000018';
UPDATE exercises SET video_url = '/exercises/dumbbell-row.webm' WHERE id = 'e0000000-0000-0000-0000-000000000019';
UPDATE exercises SET video_url = '/exercises/calf-raise.webm' WHERE id = 'e0000000-0000-0000-0000-000000000020';
UPDATE exercises SET video_url = '/exercises/face-pull.webm' WHERE id = 'e0000000-0000-0000-0000-000000000021';
UPDATE exercises SET video_url = '/exercises/hip-flexor-stretch.webm' WHERE id = 'e0000000-0000-0000-0000-000000000022';
UPDATE exercises SET video_url = '/exercises/world-greatest-stretch.webm' WHERE id = 'e0000000-0000-0000-0000-000000000023';
