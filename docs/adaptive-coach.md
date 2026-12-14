# Adaptive targets (closed-loop coach)

FitTrack's Coach can suggest small changes to the targets that already live on
`fitness_profile`. The suggestion is **deterministic**, **explainable** and
**user-confirmed**. It is not model output, it costs no AI quota, and it works with
no AI provider configured.

The loop is deliberately narrow:

```
user's own 28-day records
        │
        ▼
CoachAdaptationEngine (pure rules)  ──►  pending proposal (coach_adaptations)
        │                                        │
        │  insufficient data                     │ explicit apply
        ▼                                        ▼
    gap codes shown to user            target columns on fitness_profile
```

## Why not ask the model

A calorie or protein target is a safety-relevant number. A model that can produce a
different answer to the same data cannot be tested against a rule, and a model that
can write directly to the profile is an unbounded write path. The engine instead has a
closed set of rules, hard bounds, data gates and cooldowns; the Coach chat may discuss
the proposal, but it never computes or applies it.

## Rules

All windows are the last **28 days** in the user's own timezone. Weight comes from
`v_body_metrics_canonical`, training sessions and minutes from `WorkoutAnalytics`
(quick logs **and** structured sessions), steps from `v_daily_metrics_canonical`.

| Target | Rule | Guard |
| --- | --- | --- |
| `calorie_target` | **Lose fat:** trend ≥ −0.25 lb/week → −150 kcal; trend < −1.5 lb/week → +150 kcal. **Build strength:** trend < −0.5 → +200 kcal; trend > +1.0 → −150 kcal. | ≥ 3 weigh-ins spanning ≥ 14 days; 1,500–4,500 kcal; one change never moves more than 200 kcal |
| `protein_target_g` | 0.8 g per pound of the latest weight | needs a current weight; 60–300 g; only proposed when it differs from the current target by ≥ 15 g |
| `activity_target` | Below target − 1 sessions/week → lower toward actual (one session of headroom, floor 2). At or above target + 1 → +1 session. | ≥ 2 recorded sessions; 2–7 sessions/week |
| `weekly_minutes` | New session target × average recorded session length, rounded to 15 minutes | only when the session target changes; 60–900 minutes |
| `step_target` | Raise to the recorded average, rounded up to 500, when the average is at least 15 % above the target | ≥ 10 step days; 1,000–50,000; never lowered; at most +5,000 per proposal |

Weight trend is a least-squares weekly slope over every weigh-in in the window, not
the difference between the first and last reading, so one noisy morning cannot move a
calorie target on its own.

At most **five** changes are returned, and one review touches each target at most once
(the database row is re-validated on apply).

## Honest gaps

Missing data never becomes a guessed adjustment. The review returns stable codes and
the UI translates them into what to record next:

| Code | Meaning |
| --- | --- |
| `weight_needs_three_readings` | fewer than three weigh-ins in the window |
| `weight_needs_two_weeks` | three or more weigh-ins, but they span less than 14 days |
| `protein_needs_bodyweight` | no bodyweight reading to base protein on |
| `training_needs_two_sessions` | fewer than two completed sessions |
| `training_minutes_missing` | sessions exist but carry no duration |
| `steps_need_ten_days` | fewer than ten days with step data |
| `profile_incomplete` | the relevant target is unset on the profile |

A gap does not block the other targets; a review may propose calories while listing
that steps need more days.

## Proposal lifecycle

`coach_adaptations` (V36) stores `pending`, `applied` or `dismissed` rows. A partial
unique index makes **at most one pending proposal per user** a database guarantee, so a
double-tapped review returns the existing proposal instead of creating a second one.

* A pending proposal older than **14 days** is expired and recomputed on the next
  review; it is never applied to stale data.
* **Apply** re-reads the profile `FOR UPDATE`, checks the target allowlist, the value
  bounds and each stored `from` value, then writes every change in one transaction.
  A manual edit made after the review produces a **409** and changes nothing — a
  half-applied set of targets would be worse than reviewing again.
* **Dismiss** closes the proposal without touching the profile.
* A target that was applied enters a **14-day cooldown** (`step_target`: 28 days), so
  repeated reviews cannot walk the same number every day.
* Ownership comes from the authenticated principal. Another user's proposal is a
  plain **404**.

## API

All endpoints are authenticated and owner-scoped.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/coach/adaptations` | current targets, pending proposal, last 5 decisions |
| `POST` | `/api/v1/coach/adaptations/evaluate` | run the review; returns the pending proposal or `status: "none"` with basis + gaps |
| `POST` | `/api/v1/coach/adaptations/{id}/apply` | apply every change atomically |
| `POST` | `/api/v1/coach/adaptations/{id}/dismiss` | close without changing targets |

`evaluate` returns `status`, `window_days`, `targets`, `pending`, `basis` and `gaps`.
Each change carries `target`, `from`, `to`, a stable `rule`, the `vars` for that rule's
sentence, and an English `reason` for logs/support. The UI renders the localized
`rule + vars`, not the English sentence.

## Coach context

The V36 context projection adds:

* `targets` — the user's current goal, level, calories, protein, sessions, minutes,
  steps and sleep. `limitations` (free text that may contain medical information) is
  still excluded.
* `adaptation_history` — the last three reviews with `status`, timestamp and only
  `target`/`from`/`to`. Rule reasons and raw records are not sent.

## Tests

`CoachAdaptationAcceptanceTest` pins proposal maths, bounded values, insufficient-data
gaps, atomic apply, dismiss, stale-proposal 409, cooldown, cross-user 404 and the
context projection. `tests/coachAdaptations.test.tsx` pins the panel behaviour: review
is required before apply, gaps are listed, stale proposals are explained, and dismissed
targets stay untouched.
