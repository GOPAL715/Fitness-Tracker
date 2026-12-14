import { apiClient, json } from "./apiClient";

export type ProgramDayExercise = {
  exercise_id: string;
  name: string;
  muscle_group?: string | null;
  equipment?: string | null;
  order_index: number;
  target_sets: number;
  target_reps?: string | null;
  target_weight?: number | null;
};

export type ProgramDay = {
  id: string;
  week_number: number;
  day_index: number;
  title: string;
  workout_type: string;
  intensity?: string | null;
  duration_minutes: number;
  notes?: string | null;
  exercises: ProgramDayExercise[];
};

export type GuidedProgram = {
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  level: string;
  weeks: number;
  sessions_per_week: number;
  equipment?: string | null;
  enrollment_status?: string | null;
  days: ProgramDay[];
};

export type ProgramEnrollment = {
  id: string;
  program_id: string;
  program_title?: string | null;
  program_slug?: string | null;
  status: "active" | "completed" | "dropped";
  started_on: string;
  completed_on?: string | null;
  template_ids?: string[] | null;
};

export const getPrograms = () => apiClient<GuidedProgram[]>("/programs");

export const getMyEnrollments = () => apiClient<ProgramEnrollment[]>("/programs/mine");

export const enrollInProgram = (programId: string) =>
  apiClient<ProgramEnrollment>(`/programs/${programId}/enroll`, { method: "POST", ...json({}) });

export const completeProgram = (programId: string) =>
  apiClient<ProgramEnrollment>(`/programs/${programId}/complete`, { method: "POST", ...json({}) });

export const dropProgram = (programId: string) =>
  apiClient<ProgramEnrollment>(`/programs/${programId}/drop`, { method: "POST", ...json({}) });
