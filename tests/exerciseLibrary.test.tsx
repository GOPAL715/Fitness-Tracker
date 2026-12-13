// @vitest-environment jsdom
/**
 * Exercise Library behaviour, driven through the real component.
 *
 * <p>The library receives its data as a prop from the existing app-data read, so these tests exercise
 * the view exactly as the app mounts it. The important one is {@code secondary_muscles}: the API
 * contract declares an array and the view iterates it, so a regression to the stored CSV string would
 * throw here rather than in production.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ExerciseLibraryView } from "../src/views/ExerciseLibraryView";
import type { Exercise } from "../src/lib/types";
import type { SessionWithDetail } from "../src/lib/workoutMetrics";
import { formatDate } from "../src/lib/utils";

/** A hydrated session carrying one exercise with the given sets, for history assertions. */
function sessionWith(
  id: string,
  startedAt: string,
  exerciseId: string,
  sets: Array<{ reps: number; weight: number }>
): SessionWithDetail {
  return {
    id,
    user_id: "u1",
    title: "Session",
    workout_type: "Strength",
    started_at: startedAt,
    completed_at: startedAt,
    duration_minutes: 30,
    notes: null,
    perceived_effort: 7,
    completed: true,
    created_at: startedAt,
    exercises: [{
      id: `we-${id}`,
      workout_session_id: id,
      exercise_id: exerciseId,
      order_index: 0,
      notes: null,
      exercise: null,
      sets: sets.map((s, i) => ({
        id: `${id}-s${i}`,
        workout_exercise_id: `we-${id}`,
        set_number: i + 1,
        reps: s.reps,
        weight: s.weight,
        weight_unit: "lb",
        duration_seconds: null,
        distance: null,
        distance_unit: null,
        rpe: null,
        completed: true,
      })),
    }],
  } as SessionWithDetail;
}

function exercise(overrides: Partial<Exercise> & { id: string; name: string }): Exercise {
  return {
    description: "A standard movement",
    muscle_group: "Chest",
    secondary_muscles: [],
    equipment: "Barbell",
    difficulty: "Intermediate",
    instructions: "Brace, then press.",
    is_compound: true,
    ...overrides,
  };
}

const catalog: Exercise[] = [
  exercise({ id: "e1", name: "Bench Press", muscle_group: "Chest", equipment: "Barbell", secondary_muscles: ["Triceps", "Shoulders"] }),
  exercise({ id: "e2", name: "Squat", muscle_group: "Legs", equipment: "Barbell", secondary_muscles: ["Glutes"] }),
  exercise({ id: "e3", name: "Push-Up", muscle_group: "Chest", equipment: "Bodyweight", secondary_muscles: [] }),
  exercise({ id: "e4", name: "Running", muscle_group: "Cardio", equipment: "None", secondary_muscles: [] }),
];

const renderLibrary = (exercises: Exercise[] = catalog) =>
  render(<ExerciseLibraryView exercises={exercises} />);

/** Scope to the results area, so a name that also appears in a filter option is unambiguous. */
const results = () => screen.getByText(/exercises you can add to any workout/).closest(".flex-col") as HTMLElement;

afterEach(() => cleanup());

describe("Exercise library rendering", () => {
  it("renders every catalog exercise", () => {
    renderLibrary();
    expect(screen.getByText("Bench Press")).toBeTruthy();
    expect(screen.getByText("Squat")).toBeTruthy();
    expect(screen.getByText("Push-Up")).toBeTruthy();
    expect(screen.getByText("Running")).toBeTruthy();
  });

  it("reports the catalog size", () => {
    renderLibrary();
    expect(screen.getByText("4 exercises you can add to any workout")).toBeTruthy();
  });

  it("groups exercises by muscle group", () => {
    renderLibrary();
    // Read the group headings themselves, so a name shared with a filter option is unambiguous.
    const headings = Array.from(results().querySelectorAll("h3")).map((h) => h.textContent ?? "");
    expect(headings.some((h) => h.startsWith("Chest"))).toBe(true);
    expect(headings.some((h) => h.startsWith("Legs"))).toBe(true);
  });
});

describe("Exercise library search", () => {
  it("filters by name", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "squat" } });

    expect(screen.getByText("Squat")).toBeTruthy();
    expect(screen.queryByText("Bench Press")).toBeNull();
  });

  it("matches on muscle group", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "cardio" } });

    expect(screen.getByText("Running")).toBeTruthy();
    expect(screen.queryByText("Squat")).toBeNull();
  });

  it("matches on equipment", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "bodyweight" } });

    expect(screen.getByText("Push-Up")).toBeTruthy();
    expect(screen.queryByText("Squat")).toBeNull();
  });

  it("matches on a secondary muscle without throwing", () => {
    // The regression this guards: secondary_muscles arrived as a CSV string, so .some() threw.
    renderLibrary();
    expect(() =>
      fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "glutes" } })
    ).not.toThrow();

    expect(screen.getByText("Squat")).toBeTruthy();
    expect(screen.queryByText("Bench Press")).toBeNull();
  });

  it("is case insensitive and ignores surrounding whitespace", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "  BENCH  " } });
    expect(screen.getByText("Bench Press")).toBeTruthy();
  });

  it("shows the empty state when nothing matches", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "zzzzz" } });

    expect(screen.getByText("No exercises match")).toBeTruthy();
    expect(screen.queryByText("Bench Press")).toBeNull();
  });
});

describe("Exercise library filters", () => {
  it("filters by muscle group", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Filter by muscle group"), { target: { value: "Legs" } });

    expect(screen.getByText("Squat")).toBeTruthy();
    expect(screen.queryByText("Bench Press")).toBeNull();
  });

  it("filters by equipment", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Filter by equipment"), { target: { value: "Bodyweight" } });

    expect(screen.getByText("Push-Up")).toBeTruthy();
    expect(screen.queryByText("Squat")).toBeNull();
  });

  it("combines search with a filter", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Filter by muscle group"), { target: { value: "Chest" } });
    fireEvent.change(screen.getByLabelText("Search exercises"), { target: { value: "push" } });

    expect(screen.getByText("Push-Up")).toBeTruthy();
    expect(screen.queryByText("Bench Press")).toBeNull();
  });

  it("offers an All option that restores the full catalog", () => {
    renderLibrary();
    fireEvent.change(screen.getByLabelText("Filter by muscle group"), { target: { value: "Legs" } });
    fireEvent.change(screen.getByLabelText("Filter by muscle group"), { target: { value: "All" } });

    expect(screen.getByText("Squat")).toBeTruthy();
    expect(screen.getByText("Bench Press")).toBeTruthy();
  });
});

describe("Exercise library empty catalog", () => {
  it("shows the empty state without crashing when there are no exercises", () => {
    expect(() => renderLibrary([])).not.toThrow();
    expect(screen.getByText("No exercises match")).toBeTruthy();
    expect(screen.getByText("0 exercises you can add to any workout")).toBeTruthy();
  });

  it("tolerates a null secondary_muscles entry at render time", () => {
    // Defensive: a malformed row must not take the whole screen down.
    const broken = [exercise({ id: "b1", name: "Broken Row", secondary_muscles: null as unknown as string[] })];
    expect(() => renderLibrary(broken)).not.toThrow();
    expect(screen.getByText("Broken Row")).toBeTruthy();
  });
});

describe("Exercise library details", () => {
  it("opens a detail modal for the chosen exercise", () => {
    renderLibrary();
    fireEvent.click(within(results()).getByText("Bench Press"));

    expect(screen.getByText("Brace, then press.")).toBeTruthy();
    // Scoped to the modal: the description also renders on the card behind it.
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    expect(within(modal).getByText("A standard movement")).toBeTruthy();
  });

  it("lists secondary muscles as individual badges", () => {
    renderLibrary();
    fireEvent.click(within(results()).getByText("Bench Press"));

    // Previously a single CSV badge, or a crash once the value became a list.
    // "Shoulders" is also a muscle-group option, so scope to the modal.
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    expect(within(modal).getByText("Triceps")).toBeTruthy();
    expect(within(modal).getByText("Shoulders")).toBeTruthy();
  });

  it("omits the secondary muscle section when the list is empty", () => {
    renderLibrary();
    fireEvent.click(within(results()).getByText("Running"));
    const modal = screen.getByRole("heading", { name: "Running" }).closest(".modal") as HTMLElement;
    expect(within(modal).queryByText("Also works")).toBeNull();
  });

  it("closes the modal", () => {
    renderLibrary();
    fireEvent.click(within(results()).getByText("Bench Press"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    expect(modal).toBeTruthy();

    fireEvent.click(within(modal).getByText("Close"));
    expect(screen.queryByText("Brace, then press.")).toBeNull();
  });

  it("shows demo media when the catalog carries a video URL", () => {
    renderLibrary([exercise({ id: "e9", name: "Deadlift", video_url: "https://example.test/deadlift.mp4" })]);
    fireEvent.click(within(results()).getByText("Deadlift"));

    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    const video = modal.querySelector("video");
    expect(video).toBeTruthy();
    expect(video?.getAttribute("src")).toBe("https://example.test/deadlift.mp4");
    // Catalogued demos are animations: they must loop muted without a press on play.
    expect(video?.autoplay).toBe(true);
    expect(video?.muted).toBe(true);
    expect(video?.loop).toBe(true);
  });

  it("shows card thumbnails, start/end stills and a poster for vendored animations", () => {
    renderLibrary([
      exercise({ id: "e9", name: "Goblet Squat", video_url: "/exercises/squat.webm" }),
    ]);

    // Card thumbnail is the animation's poster frame, before any modal opens.
    const thumb = results().querySelector("img");
    expect(thumb?.getAttribute("src")).toBe("/exercises/squat.jpg");

    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    const video = modal.querySelector("video");
    expect(video?.getAttribute("poster")).toBe("/exercises/squat.jpg");
    expect(screen.getByAltText("Goblet Squat start position").getAttribute("src")).toBe("/exercises/squat.jpg");
    expect(screen.getByAltText("Goblet Squat end position").getAttribute("src")).toBe("/exercises/squat-end.jpg");
    expect(within(modal).getByText("Start position")).toBeTruthy();
    expect(within(modal).getByText("End position")).toBeTruthy();
  });

  it("slow-motion toggle sets playbackRate to 0.5 and back", () => {
    renderLibrary([
      exercise({ id: "e9", name: "Goblet Squat", video_url: "/exercises/squat.webm" }),
    ]);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    const video = modal.querySelector("video") as HTMLVideoElement;

    fireEvent.click(within(modal).getByRole("button", { name: /slow motion/i }));
    expect(video.playbackRate).toBe(0.5);

    fireEvent.click(within(modal).getByRole("button", { name: /normal speed/i }));
    expect(video.playbackRate).toBe(1);
  });

  it("does not autoplay when the user prefers reduced motion", () => {
    const original = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {},
      }),
    });
    try {
      renderLibrary([
        exercise({ id: "e9", name: "Goblet Squat", video_url: "/exercises/squat.webm" }),
      ]);
      fireEvent.click(within(results()).getByText("Goblet Squat"));
      const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
      const video = modal.querySelector("video") as HTMLVideoElement;
      expect(video.autoplay).toBe(false);
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: original });
    }
  });

  it("hands the exercise to the host logger from the detail view", () => {
    const onLogExercise = vi.fn();
    const target = exercise({ id: "e9", name: "Goblet Squat", video_url: "/exercises/squat.webm" });
    render(<ExerciseLibraryView exercises={[target]} onLogExercise={onLogExercise} />);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    fireEvent.click(within(modal).getByRole("button", { name: /log this exercise/i }));
    expect(onLogExercise).toHaveBeenCalledWith(target);
    // The detail modal closes so the logger is not stacked under it.
    expect(screen.queryByText("Brace, then press.")).toBeNull();
  });

  it("highlights primary and secondary muscles on the body map", () => {
    renderLibrary();
    fireEvent.click(within(results()).getByText("Bench Press"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    const region = (name: string) => modal.querySelector(`[data-region="${name}"]`);
    // Bench Press fixture: Chest primary, Triceps + Shoulders secondary.
    expect(region("chest")?.getAttribute("fill")).toBe("#38bdf8");
    expect(region("chest")?.getAttribute("fill-opacity")).toBe("1");
    expect(region("triceps")?.getAttribute("fill-opacity")).toBe("0.45");
    expect(region("delts-front")?.getAttribute("fill-opacity")).toBe("0.45");
    // Untouched regions stay inactive.
    expect(region("quads")?.getAttribute("fill")).toBe("#2b3a4f");
    expect(within(modal).getByText("Muscle map")).toBeTruthy();
  });

  it("maps a kickback to triceps, not biceps, despite the shared Arms group", () => {
    renderLibrary([
      exercise({
        id: "e9", name: "Triceps Kickback", muscle_group: "Arms", equipment: "Dumbbell",
        secondary_muscles: ["Latissimus Dorsi"],
      }),
    ]);
    fireEvent.click(within(results()).getByText("Triceps Kickback"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    const region = (name: string) => modal.querySelector(`[data-region="${name}"]`);
    expect(region("triceps")?.getAttribute("fill-opacity")).toBe("1");
    expect(region("biceps")?.getAttribute("fill")).toBe("#2b3a4f");
    expect(region("lats")?.getAttribute("fill-opacity")).toBe("0.45");
  });

  it("shows personal history: sessions logged, last performed, best estimated 1RM", () => {
    const target = exercise({ id: "e9", name: "Goblet Squat" });
    const sessions = [
      sessionWith("s1", "2026-12-01T10:00:00Z", "e9", [{ reps: 5, weight: 100 }]),
      sessionWith("s2", "2026-12-10T10:00:00Z", "e9", [{ reps: 3, weight: 110 }]),
      sessionWith("s3", "2026-12-11T10:00:00Z", "other-id", [{ reps: 5, weight: 999 }]),
    ];
    render(<ExerciseLibraryView exercises={[target]} sessions={sessions} />);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    expect(within(modal).getByText("Your history")).toBeTruthy();
    expect(within(modal).getByText("2 sessions logged")).toBeTruthy();
    expect(within(modal).getByText(`Last performed ${formatDate("2026-12-10")}`)).toBeTruthy();
    // Best across both sessions: max(100x5=116.7, 110x3=121) — the other exercise's 999 is excluded.
    expect(within(modal).getByText("Best est. 1RM 121 lb")).toBeTruthy();
  });

  it("shows an honest empty history, and no history section without sessions data", () => {
    const target = exercise({ id: "e9", name: "Goblet Squat" });
    const { unmount } = render(<ExerciseLibraryView exercises={[target]} sessions={[]} />);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    let modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    expect(within(modal).getByText(/Not logged yet/)).toBeTruthy();
    unmount();

    render(<ExerciseLibraryView exercises={[target]} />);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    expect(within(modal).queryByText("Your history")).toBeNull();
  });

  it("shows the personal record even when no sessions are loaded", () => {
    const target = exercise({ id: "e9", name: "Goblet Squat" });
    render(
      <ExerciseLibraryView
        exercises={[target]}
        sessions={[]}
        records={[{
          id: "pr1", exercise: "Goblet Squat", record_value: 174, unit: "lb",
          achieved_date: "2026-12-10", previous_value: 160,
        }]}
      />
    );
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    expect(modal.textContent).toContain("Personal record: 174 lb");
    expect(within(modal).queryByText(/Not logged yet/)).toBeNull();
  });

  it("adds the exercise to a chosen template and confirms inline", async () => {
    const onAddToTemplate = vi.fn().mockResolvedValue(undefined);
    const target = exercise({ id: "e9", name: "Goblet Squat" });
    render(
      <ExerciseLibraryView
        exercises={[target]}
        templates={[{ id: "t1", name: "Push Day" }, { id: "t2", name: "Leg Day" }]}
        onAddToTemplate={onAddToTemplate}
      />
    );
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    fireEvent.click(within(modal).getByRole("button", { name: /choose a template/i }));
    fireEvent.click(within(modal).getByRole("button", { name: "Leg Day" }));

    expect(onAddToTemplate).toHaveBeenCalledWith("t2", target);
    expect(await within(modal).findByText("Added to Leg Day.")).toBeTruthy();
  });

  it("hands the exercise to the weekly-plan form from the detail view", () => {
    const onAddToPlan = vi.fn();
    const target = exercise({ id: "e9", name: "Goblet Squat" });
    render(<ExerciseLibraryView exercises={[target]} onAddToPlan={onAddToPlan} />);
    fireEvent.click(within(results()).getByText("Goblet Squat"));
    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;

    fireEvent.click(within(modal).getByRole("button", { name: /add to weekly plan/i }));
    expect(onAddToPlan).toHaveBeenCalledWith(target);
    expect(screen.queryByText("Brace, then press.")).toBeNull();
  });

  it("shows a demo image (not a video) for image URLs, with the attribution credit", () => {
    // The V21 catalog stores JPEG demo photos in video_url; the detail view must render
    // those as images and carry the CC BY-SA attribution for the one Wikimedia photo.
    renderLibrary([exercise({ id: "e9", name: "Burpee", video_url: "https://example.test/burpee.jpg" })]);
    fireEvent.click(within(results()).getByText("Burpee"));

    const modal = screen.getByText("Brace, then press.").closest(".modal") as HTMLElement;
    const img = modal.querySelector("img");
    expect(img?.getAttribute("src")).toBe("https://example.test/burpee.jpg");
    expect(modal.querySelector("video")).toBeNull();
    expect(within(modal).getByText(/Taco fleur/)).toBeTruthy();
  });
});
