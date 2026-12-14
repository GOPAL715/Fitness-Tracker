// @vitest-environment jsdom
/**
 * GuidedPrograms panel against a mocked program API: catalog rendering, day expansion,
 * enroll -> templates notice + parent refresh, and the complete lifecycle. The enrollment
 * side effects themselves are pinned by GuidedProgramAcceptanceTest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import GuidedPrograms from "../src/views/GuidedPrograms";
import {
  completeProgram, dropProgram, enrollInProgram, getMyEnrollments, getPrograms,
  type GuidedProgram, type ProgramEnrollment,
} from "../src/lib/api/programApi";

vi.mock("../src/lib/api/programApi", () => ({
  getPrograms: vi.fn(),
  getMyEnrollments: vi.fn(),
  enrollInProgram: vi.fn(),
  completeProgram: vi.fn(),
  dropProgram: vi.fn(),
}));

const mockCatalog = vi.mocked(getPrograms);
const mockMine = vi.mocked(getMyEnrollments);
const mockEnroll = vi.mocked(enrollInProgram);
const mockComplete = vi.mocked(completeProgram);
const mockDrop = vi.mocked(dropProgram);

const PROGRAM: GuidedProgram = {
  id: "p1",
  slug: "foundations-strength",
  title: "Foundations Strength",
  description: "A four-week introduction.",
  level: "Beginner",
  weeks: 4,
  sessions_per_week: 3,
  equipment: "Bodyweight, Dumbbell",
  days: [
    {
      id: "d1", week_number: 1, day_index: 0, title: "Week 1 · Full-body A",
      workout_type: "Strength", duration_minutes: 45,
      exercises: [
        { exercise_id: "e1", name: "Glute Bridge", order_index: 0, target_sets: 3, target_reps: "10-15" },
        { exercise_id: "e2", name: "Push-Up", order_index: 1, target_sets: 3, target_reps: "6-12" },
      ],
    },
  ],
};

const ACTIVE: ProgramEnrollment = {
  id: "en1", program_id: "p1", status: "active", started_on: "2026-12-14",
  template_ids: ["t1", "t2"],
};

beforeEach(() => {
  for (const m of [mockCatalog, mockMine, mockEnroll, mockComplete, mockDrop]) m.mockReset();
  mockCatalog.mockResolvedValue([PROGRAM]);
  mockMine.mockResolvedValue([]);
});

afterEach(() => cleanup());

describe("GuidedPrograms", () => {
  it("renders the catalog and expands a day's exercises", async () => {
    render(<GuidedPrograms />);
    expect(await screen.findByText("Foundations Strength")).toBeTruthy();
    expect(screen.getByText(/4 weeks/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /view days/i }));
    expect(await screen.findByText(/Glute Bridge 3×10-15/)).toBeTruthy();
    expect(screen.getAllByText(/Week 1/).length).toBeGreaterThan(0);
  });

  it("enrolling reports the templates added and refreshes the parent", async () => {
    const onEnrolled = vi.fn();
    mockEnroll.mockResolvedValue(ACTIVE);
    mockMine.mockResolvedValueOnce([]).mockResolvedValue([ACTIVE]);

    render(<GuidedPrograms onEnrolled={onEnrolled} />);
    fireEvent.click(await screen.findByRole("button", { name: /^enroll$/i }));

    await waitFor(() => expect(mockEnroll).toHaveBeenCalledWith("p1"));
    // The notice and the enrolled line both report the copied templates.
    expect((await screen.findAllByText("2 templates added to your workouts.")).length).toBeGreaterThan(0);
    expect(onEnrolled).toHaveBeenCalled();
    expect(await screen.findByText("Enrolled")).toBeTruthy();
    expect(screen.getByRole("button", { name: /mark complete/i })).toBeTruthy();
  });

  it("completing closes the enrollment", async () => {
    mockMine.mockResolvedValue([ACTIVE]);
    mockComplete.mockResolvedValue({ ...ACTIVE, status: "completed", completed_on: "2026-12-14" });
    mockMine.mockResolvedValueOnce([ACTIVE]).mockResolvedValue([{ ...ACTIVE, status: "completed" }]);

    render(<GuidedPrograms />);
    fireEvent.click(await screen.findByRole("button", { name: /mark complete/i }));

    await waitFor(() => expect(mockComplete).toHaveBeenCalledWith("p1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /mark complete/i })).toBeNull());
    expect(mockDrop).not.toHaveBeenCalled();
  });

  it("shows a load error instead of an empty catalog fiction", async () => {
    mockCatalog.mockRejectedValue(new Error("down"));
    render(<GuidedPrograms />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("Guided programs could not be loaded.")).toBeTruthy();
  });
});
