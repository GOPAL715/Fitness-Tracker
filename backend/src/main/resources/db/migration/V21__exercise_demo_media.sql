-- V21: exercise demo media for the V16 catalog.
--
-- exercises.video_url (added in V20) shipped with every row NULL, so the Exercise
-- library's Demo section never rendered for any exercise. This migration catalogues
-- one demo image per seeded exercise (the UI renders non-video URLs as images).
--
-- Sources (verified 2026-12-12, every URL fetched and checked as a JPEG):
--   * Free Exercise DB (https://github.com/yuhonas/free-exercise-db), Unlicense
--     (public domain). Images are pinned to commit
--     c8b21064cd8f2f36263125e21edb98eab00286b6 so an upstream rename or edit
--     cannot silently change or break a catalogued URL. Each entry's 0.jpg is its
--     start-position frame, matching the detail view's "Demo" presentation.
--   * Burpee: the dataset's Burpees entry carries no photo (images: []), so this
--     one comes from Wikimedia Commons instead - "Burpee 7 Land.jpg" by Taco
--     fleur, CC BY-SA 4.0 (attribution is rendered in ExerciseLibraryView).
--     Served as an 800px thumbnail via Special:FilePath.
--
-- Matching is by the stable V16 ids, equipment considered where the dataset
-- offers variants (e.g. our dumbbell Row uses the two-dumbbell row entry, and
-- Dumbbell Row uses the one-arm entry its instructions describe).

UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Barbell_Bench_Press_-_Medium_Grip/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000001';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Barbell_Squat/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000002';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Pushups/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000003';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Running_Treadmill/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000004';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Pullups/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000005';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Barbell_Deadlift/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000006';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Standing_Military_Press/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000007';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Bent_Over_Two-Dumbbell_Row/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000008';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Dumbbell_Lunges/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000009';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Plank/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000010';
UPDATE exercises SET video_url = 'https://commons.wikimedia.org/wiki/Special:FilePath/Burpee_7_Land.jpg?width=800' WHERE id = 'e0000000-0000-0000-0000-000000000011';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Mountain_Climbers/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000012';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Butt_Lift_Bridge/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000013';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Side_Lateral_Raise/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000014';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Dumbbell_Bicep_Curl/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000015';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Tricep_Dumbbell_Kickback/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000016';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Lying_Leg_Curls/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000017';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Leg_Press/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000018';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/One-Arm_Dumbbell_Row/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000019';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Standing_Calf_Raises/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000020';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Face_Pull/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000021';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Kneeling_Hip_Flexor/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000022';
UPDATE exercises SET video_url = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/c8b21064cd8f2f36263125e21edb98eab00286b6/exercises/Worlds_Greatest_Stretch/0.jpg' WHERE id = 'e0000000-0000-0000-0000-000000000023';
