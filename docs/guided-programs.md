# Guided programs and challenge visibility (V37)

Owned, structured content for the Workouts tab, plus opt-in public challenges.

## Guided programs

`guided_programs` is a small authored catalog seeded by V37 — three four-week programs
(Foundations Strength, Strength Basics, Endurance Builder), each with 12 days (3 sessions a
week) and 4 exercises per day. Every exercise references a row of the existing seeded exercise
library (V16/V32), so program days render with the same exercise names, muscle groups and
equipment as the rest of the app. The catalog is read-only through the API.

Content is general training structure authored for this app. It is labelled as such in the UI
("general training structure, not medical advice") and makes no measured-outcome claims.

### Enrollment

`POST /api/v1/programs/{id}/enroll` is the one deliberate side effect:

1. The program must exist and be active, else **404**.
2. If the caller already has an *active* enrollment in it, the call is a **409** (a partial
   unique index makes this a database guarantee, not just a check).
3. Each program day is copied into the caller's own `workout_templates` row (name
   `<Program> · <Day>`, description from the day's notes) with `workout_template_exercises`
   rows for sets/reps/weight. The created template ids are stored on the enrollment
   (`template_ids` jsonb).
4. The copies are ordinary owned templates from then on: the user can start, edit or delete
   them in the Templates tab like any other template.

`complete` and `drop` close the active enrollment (`completed_on` is stamped on completion).
Neither deletes the copied templates — dropping a program you already copied the workouts from
should not silently destroy your templates. Re-enrolling after completing or dropping is
allowed and creates a fresh set of template copies.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/programs` | Active catalog with days + exercises, and the caller's latest `enrollment_status` per program |
| `GET` | `/api/v1/programs/mine` | The caller's enrollments (status, dates, copied template ids) |
| `POST` | `/api/v1/programs/{id}/enroll` | Enroll and copy days into owned templates (`409` if already active) |
| `POST` | `/api/v1/programs/{id}/complete` | Close the active enrollment as completed (`404` if none) |
| `POST` | `/api/v1/programs/{id}/drop` | Close the active enrollment as dropped (`404` if none) |

## Challenge visibility

`challenges.visibility` (V37) is `private` or `public` and defaults to **private** — including
every row created before V37, so no existing challenge becomes public by upgrade.

* **Private** (the default): today's semantics unchanged. Participants and invitees only;
  detail and comments 404 for non-participants; the challenge never appears in discover and
  cannot be joined by id (join answers the same 404 as a missing challenge).
* **Public**: listed in `GET /api/v1/challenges/discover` for non-participants and joinable by
  id. Detail, leaderboard and comments remain participant-only after joining.
* An unrecognised visibility value on create is a **400**, not a silent default.

Visibility is creator-chosen at creation time and is returned on every challenge view so the
UI can label public challenges in lists.
