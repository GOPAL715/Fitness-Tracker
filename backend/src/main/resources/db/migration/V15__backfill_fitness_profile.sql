-- Repairs accounts that have no fitness_profile row.
--
-- The profile row has always been required: /app-data returns profile:null without one, the Profile
-- screen cannot save, analytics targets read NULL, and the onboarding gate never fires. Two paths
-- could leave an account without one:
--
--   1. Accounts created before AuthService.createStarterProfile existed. Registration now creates
--      the row in the same transaction as the account, but rows inserted by the older build were
--      never backfilled.
--   2. DELETE /api/v1/fitness-profile/{id} is a routable, ownership-checked endpoint, so a client
--      can remove the singleton and leave the account profile-less again.
--
-- The values are byte-for-byte the ones AuthService.createStarterProfile inserts for a new account,
-- so every account - old or new - starts from one canonical definition rather than a second,
-- drifting one. display_name 'Alex Morgan' is the documented "not set up yet" marker: it is what
-- needsOnboarding() keys on, so a repaired account lands on the onboarding screen exactly like a
-- brand-new one and the placeholder is replaced with the person's real details before the app is
-- used. No existing row is touched: the WHERE NOT EXISTS predicate makes this idempotent and
-- leaves completed profiles alone.
INSERT INTO fitness_profile (
    user_id, display_name, goal, fitness_level, equipment, limitations,
    activity_target, weekly_minutes, sleep_target_hours, step_target,
    calorie_target, protein_target_g, water_target_oz, target_weight_lb
)
SELECT u.id, 'Alex Morgan', 'Build strength', 'Intermediate', 'Full gym', 'None',
       4, 180, 8, 10000, 2400, 150, 100, 175
FROM app_users u
WHERE NOT EXISTS (SELECT 1 FROM fitness_profile p WHERE p.user_id = u.id);
