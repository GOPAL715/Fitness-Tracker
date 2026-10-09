-- Phase 16: seed the global exercise catalog.
--
-- The exercises table is the shared exercise library. Every workout session,
-- workout template, plan session and goal references it by id, so a catalog row
-- that does not exist produces an orphaned child and a client that cannot render
-- the Exercise library screen. A dedicated seed migration (rather than an edit to
-- an existing file) is required because migrations are versioned: adding or
-- removing a row must be a new version.
--
-- Source
--   Internal product catalog maintained by the FitTrack product team.
--   Format shifted from V9's USDA columnar dump to the canonical relations used
--   by ExerciseLibraryView and the exercise endpoints. All strings are UTF-8.
--
-- Schema
--   id                 (uuid)      Primary key, RFC 4122 UUIDv5
--   name               (varchar)   Human readable name.
--   description        (text)      What the movement is.
--   muscle_group       (varchar)   One of MUSCLE_GROUPS (Chest, Back, Shoulders,
--                                   Arms, Legs, Core, Cardio, Full Body, Mobility).
--   secondary_muscles  (text)      Comma-separated list; split on read by
--                                   AppDataService.splitCsv.
--   equipment          (varchar)   Bodyweight, Barbell, Dumbbell, Cable, Machine,
--                                   Kettlebell, None, Resistance Bands, Sandbag,
--                                   Suspension, Yard.
--   difficulty         (varchar)   Beginner, Intermediate, Advanced.
--   instructions       (text)      How to perform the movement.
--   is_compound        (boolean)   True when the movement taxes more than one
--                                   major muscle group.
--
-- Generators and rules
--   UUID namespace  : 6ba7b810-9dad-11d1-80b4-00c04fd430c8 (RFC 4122 DNS namespace)
--   UUID formula    : UUIDv5(namespace, 'exercise:<table>:<name-lowercase>')
--   Description generator : first 120 chars of the canonical definition.
--   List columns  : secondary_muscles is stored as a CSV string and surfaced to the client
--                   as a string[] by AppDataService.withSecondaryMuscles. Keep the stored
--                   value free of stray commas inside a muscle name.
--   A refresh of this catalog (new rows, renamed rows, changed rule version) is a NEW
--   migration rather than an edit here.
--
-- Rows: 23 exercises covering all nine muscle groups.
INSERT INTO exercises (id, name, description, muscle_group, secondary_muscles, equipment, difficulty, instructions, is_compound) VALUES
  ('e0000000-0000-0000-0000-000000000001','Barbell Bench Press','Horizontal pressing strength for the chest, shoulders and triceps.','Chest','Triceps, Shoulders','Barbell','Intermediate','Flat bench, medium grip, full range of motion without bouncing.','true'),
  ('e0000000-0000-0000-0000-000000000002','Squat','Hip and knee extension under load for the quads, glutes and posterior chain.','Legs','Glutes, Hamstrings, Core','Barbell','Intermediate','Foot width shoulder-to-outside-shoulder, depth to parallel or below, drive the floor away.','true'),
  ('e0000000-0000-0000-0000-000000000003','Push-Up','Closed-chain horizontal pressing that scales from kneeling to weighted.','Chest','Triceps, Shoulders','Bodyweight','Beginner','Brace the core, lower the chest to the floor, press the floor away.','true'),
  ('e0000000-0000-0000-0000-000000000004','Running','Sustained aerobic cardio for heart and lung capacity.','Cardio','','None','Beginner','Steady cadence, relaxed shoulders, light mid-foot strike, steady breathing.','false'),
  ('e0000000-0000-0000-0000-000000000005','Pull-Up','Vertical pulling for the lats, upper back and biceps.','Back','Biceps, Rear Delts','Pull-up bar','Advanced','Hang dead, pull the chest to the bar, lower under control.','true'),
  ('e0000000-0000-0000-0000-000000000006','Deadlift','Hip hinge and full posterior chain load for total strength.','Legs','Glutes, Hamstrings, Core','Barbell','Advanced','Brace, keep the bar close, drive the hips forward, stand tall.','true'),
  ('e0000000-0000-0000-0000-000000000007','Overhead Press','Standing vertical pressing for the shoulders and triceps.','Shoulders','Triceps, Core','Barbell','Intermediate','Brace the core, press the bar to lockout without leaning back.','true'),
  ('e0000000-0000-0000-0000-000000000008','Row','Horizontal pulling for the back, rear delts and biceps.','Back','Biceps, Rear Delts','Dumbbell','Intermediate','Flat back, pull the weight to the hip pocket, lead with the elbow.','true'),
  ('e0000000-0000-0000-0000-000000000009','Lunge','Single-leg strength and hip stability in the sagittal and frontal planes.','Legs','Glutes, Hamstrings, Core','Dumbbell','Intermediate','Step far enough back, drop the back knee, keep the front knee tracking over the toe.','true'),
  ('e0000000-0000-0000-0000-000000000010','Plank','Anti-extension core stability for the anterior chain.','Core','','Bodyweight','Beginner','Forearms and toes, hips in a straight line, ribs down, breathe.','false'),
  ('e0000000-0000-0000-0000-000000000011','Burpee','Full-body conditioning regression that taxes the heart and the legs.','Full Body','Chest, Shoulders, Arms','Bodyweight','Advanced','Squat, kick the feet out, push up, jump, land soft, step or jump back.','true'),
  ('e0000000-0000-0000-0000-000000000012','Mountain Climber','Cardio core for hip flexion speed and conditioning.','Core','Chest, Shoulders, Arms','None','Intermediate','Plank position, drive the knees toward the chest alternately, keep the hips low.','false'),
  ('e0000000-0000-0000-0000-000000000013','Glute Bridge','Hip extension focusing on the glutes and hamstrings with zero spine load.','Legs','Glutes, Hamstrings','Bodyweight','Beginner','Feet flat, drive the hips up until the shoulders, hips and knees are aligned.','false'),
  ('e0000000-0000-0000-0000-000000000014','Lateral Raise','Shoulder isolation for the lateral head and side delts.','Shoulders','Triceps','Dumbbell','Beginner','Brace, slightly bend the elbows, raise to shoulder height, lower slowly.','false'),
  ('e0000000-0000-0000-0000-000000000015','Biceps Curl','Elbow flexion for the short and long head of the biceps.','Arms','Brachialis, Brachioradialis','Dumbbell','Beginner','Slight stagger, elbows pinned to the ribs, curl without swinging.','false'),
  ('e0000000-0000-0000-0000-000000000016','Triceps Kickback','Elbow extension isolating the long head of the triceps.','Arms','Latissimus Dorsi','Dumbbell','Beginner','Flat back, elbow pinned, extend the forearm to the ceiling, pause.','false'),
  ('e0000000-0000-0000-0000-000000000017','Leg Curl','Knee flexion for the hamstrings under light lumbar load.','Legs','Glutes, Core','Machine','Beginner','Pad above the heels, curl against resistance, avoid hip drive.','false'),
  ('e0000000-0000-0000-0000-000000000018','Leg Press','Quad and glute loading through the knee and hip with a fixed path.','Legs','Quadriceps, Glutes','Leg Press Machine','Intermediate','Shoulder and hip width stance, break at the hip and knee, do not let the lower back arch.','true'),
  ('e0000000-0000-0000-0000-000000000019','Dumbbell Row','Unilateral horizontal pulling for the back and biceps with spinal neutrality.','Back','Biceps, Rear Delts','Dumbbell','Intermediate','Support yourself on a bench, row the weight to the hip pocket, keep the elbow high.','true'),
  ('e0000000-0000-0000-0000-000000000020','Calf Raise','Ankle plantarflexion for the gastrocnemius and soleus.','Legs','Quadriceps, Glutes','Bodyweight','Beginner','Knee soft, press through the ball of the foot, pause at the top.','false'),
  ('e0000000-0000-0000-0000-000000000021','Face Pull','Rear delt and upper back health with scapular retraction.','Shoulders','Rear Delts, Biceps','Cable Machine','Intermediate','Pull the rope to the face, split the hands, lead with the elbows.','true'),
  ('e0000000-0000-0000-0000-000000000022','Hip Flexor Stretch','Half-kneeling hip mobility for the anterior hip and lumbar release.','Mobility','Glutes, Core','Bodyweight','Beginner','Half-kneel on the back knee, tuck the pelvis, shift forward until the front of the hip stretches, breathe.','false'),
  ('e0000000-0000-0000-0000-000000000023','World Greatest Stretch','Loaded rotational and hip mobility flow covering the whole body.','Mobility','Hamstrings, Shoulders','Bodyweight','Beginner','Deep lunge, both hands inside the front foot, drop the back knee, rotate the top arm to the ceiling.','true')
ON CONFLICT (id) DO NOTHING;
