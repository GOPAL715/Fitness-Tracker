-- V32: second exercise-catalog batch (16 rows, ids continuing the V16 scheme).
--
-- Fills the gaps lifters hit first: hip thrust, Romanian deadlift, lat pulldown,
-- incline bench, front squat, seated row, Bulgarian split squat, cable fly,
-- leg extension, dumbbell shrug, hammer curl, triceps pushdown, Arnold press,
-- plus cycling, swimming and dead bug so cardio/core coverage matches the
-- workout types the logger offers. No demo media on these rows yet: the library
-- renders instructions-only detail until clips are vendored (V21–V23 pattern).

INSERT INTO exercises (id, name, description, muscle_group, secondary_muscles, equipment, difficulty, instructions, is_compound) VALUES
  ('e0000000-0000-0000-0000-000000000024','Hip Thrust','Barbell hip extension isolating the glutes with the upper back supported.','Legs','Hamstrings, Core','Barbell','Intermediate','Upper back on a bench, bar over the hips, drive through the heels until hips lock out, pause.','true'),
  ('e0000000-0000-0000-0000-000000000025','Lat Pulldown','Vertical cable pulling for the lats when a pull-up bar routine needs load.','Back','Biceps, Rear Delts','Cable Machine','Intermediate','Thighs padded, pull the bar to the upper chest leading with the elbows, control the return.','true'),
  ('e0000000-0000-0000-0000-000000000026','Incline Bench Press','Upper-chest pressing at a 30–45 degree incline.','Chest','Shoulders, Triceps','Barbell','Intermediate','Bench at 30–45 degrees, medium grip, lower to the upper chest and press to lockout.','true'),
  ('e0000000-0000-0000-0000-000000000027','Cable Fly','Cable chest fly stretching the pecs under constant tension.','Chest','Shoulders','Cable Machine','Beginner','Pulleys at shoulder height, soft elbows, sweep the hands together in a wide arc.','false'),
  ('e0000000-0000-0000-0000-000000000028','Leg Extension','Machine knee extension isolating the quadriceps.','Legs','Quadriceps','Machine','Beginner','Pad above the ankles, extend fully without swinging the hips, lower slowly.','false'),
  ('e0000000-0000-0000-0000-000000000029','Romanian Deadlift','Hip-hinge deadlift variant loading the hamstrings and glutes eccentrically.','Legs','Glutes, Core','Barbell','Intermediate','Soft knees, hinge the hips back keeping the bar close, feel the hamstring stretch, stand tall.','true'),
  ('e0000000-0000-0000-0000-000000000030','Bulgarian Split Squat','Rear-foot-elevated single-leg squat for quads, glutes and balance.','Legs','Glutes, Quadriceps','Dumbbell','Advanced','Rear foot on a bench, drop straight down through the front leg, torso slightly forward.','true'),
  ('e0000000-0000-0000-0000-000000000031','Seated Row','Seated cable row for mid-back thickness and scapular control.','Back','Biceps, Rear Delts','Cable Machine','Intermediate','Chest tall, pull the handle to the stomach, squeeze the shoulder blades together.','true'),
  ('e0000000-0000-0000-0000-000000000032','Dumbbell Shrug','Trap elevation with dumbbells for upper-back mass.','Shoulders','Trapezius','Dumbbell','Beginner','Shrug straight up toward the ears, pause, lower slowly without rolling the shoulders.','false'),
  ('e0000000-0000-0000-0000-000000000033','Hammer Curl','Neutral-grip curl loading the brachialis and forearms.','Arms','Brachialis, Brachioradialis','Dumbbell','Beginner','Palms facing each other, curl without swinging, keep the elbows pinned.','false'),
  ('e0000000-0000-0000-0000-000000000034','Triceps Pushdown','Cable elbow extension isolating the triceps lateral head.','Arms','Shoulders','Cable Machine','Beginner','Elbows pinned to the sides, press the bar to full extension, control the return.','false'),
  ('e0000000-0000-0000-0000-000000000035','Arnold Press','Rotational dumbbell press hitting all three shoulder heads.','Shoulders','Triceps','Dumbbell','Intermediate','Start palms facing you, rotate palms forward as you press overhead.','true'),
  ('e0000000-0000-0000-0000-000000000036','Front Squat','Barbell front-rack squat with an upright torso and quad emphasis.','Legs','Quadriceps, Core','Barbell','Advanced','Bar racked on the front delts, elbows high, squat keeping the torso upright.','true'),
  ('e0000000-0000-0000-0000-000000000037','Cycling','Sustained aerobic leg work, in or out of the saddle.','Cardio','Quadriceps, Glutes','None','Beginner','Steady cadence, relaxed grip, drive through the whole pedal stroke.','true'),
  ('e0000000-0000-0000-0000-000000000038','Swimming','Full-body aerobic conditioning with low joint impact.','Cardio','Shoulders, Back, Legs','None','Intermediate','Long strokes, rhythmic breathing, keep the hips high in the water.','true'),
  ('e0000000-0000-0000-0000-000000000039','Dead Bug','Anti-extension core drill pairing opposite arm and leg movement.','Core','Spinal Stabilizers','Bodyweight','Beginner','On your back arms up, lower opposite arm and leg while pressing the low back to the floor.','false')
ON CONFLICT (id) DO NOTHING;
