import { apiClient, json } from "./apiClient";

export type FriendRef = {
  user_id: string;
  email?: string | null;
  display_name?: string | null;
};

export type FriendRequestRef = FriendRef & { request_id: string };

export type FriendsOverview = {
  friends: FriendRef[];
  incoming: FriendRequestRef[];
  outgoing: FriendRequestRef[];
};

export type FriendSearchResult = FriendRef & {
  status: "none" | "outgoing" | "incoming" | "friends";
  request_id?: string;
};

export type ChallengeMetric = "WORKOUTS" | "MINUTES" | "STEPS";

export type ChallengeVisibility = "private" | "public";

export type Challenge = {
  id: string;
  creator_id: string;
  title: string;
  description?: string | null;
  metric: ChallengeMetric;
  visibility?: ChallengeVisibility;
  target: number;
  starts_on: string;
  ends_on: string;
  participant_count: number;
  joined: boolean;
  mine: number;
  completed: boolean;
};

export type LeaderboardEntry = {
  user_id: string;
  display_name?: string | null;
  email?: string | null;
  me: boolean;
  progress: number;
  completed: boolean;
  joined_at: string;
};

export type ChallengeDetail = Challenge & { leaderboard: LeaderboardEntry[] };

export type ChallengeInvite = {
  invite_id: string;
  challenge_id: string;
  title: string;
  metric: ChallengeMetric;
  target: number;
  ends_on: string;
  invited_by: string;
  invited_by_name?: string | null;
  created_at: string;
};

export type CreateChallengePayload = {
  title: string;
  description?: string | null;
  metric: ChallengeMetric;
  target: number;
  visibility?: ChallengeVisibility;
  starts_on?: string | null;
  ends_on?: string | null;
};

export type CaloriesLeaderboardRow = {
  name: string;
  calories: number;
  days: number;
  you: boolean;
};

export type CaloriesRange = "today" | "week" | "month" | "all";
export type CaloriesScope = "friends" | "global";

/** Live-computed calories leaderboard (canonical daily calories; see LeaderboardController). */
export const getCaloriesLeaderboard = (range: CaloriesRange, scope: CaloriesScope) =>
  apiClient<CaloriesLeaderboardRow[]>(
    `/leaderboard/calories?range=${encodeURIComponent(range)}&scope=${encodeURIComponent(scope)}`,
  );

export const getFriendsOverview = () =>
  apiClient<FriendsOverview>("/friends");

export const searchFriends = (email: string) =>
  apiClient<FriendSearchResult[]>(`/friends/search?email=${encodeURIComponent(email.trim())}`);

export const sendFriendRequest = (userId: string) =>
  apiClient<{ request_id: string; status: string }>("/friends/requests", {
    method: "POST",
    ...json({ addressee_id: userId }),
  });

export const acceptFriendRequest = (requestId: string) =>
  apiClient(`/friends/requests/${requestId}/accept`, { method: "POST", ...json({}) });

export const declineFriendRequest = (requestId: string) =>
  apiClient(`/friends/requests/${requestId}/decline`, { method: "POST", ...json({}) });

export const removeFriend = (userId: string) =>
  apiClient(`/friends/${userId}`, { method: "DELETE" });

export const createChallenge = (payload: CreateChallengePayload) =>
  apiClient<Challenge>("/challenges", { method: "POST", ...json(payload) });

export const listMyChallenges = () => apiClient<Challenge[]>("/challenges");

export const discoverChallenges = () => apiClient<Challenge[]>("/challenges/discover");

export const getChallenge = (id: string) => apiClient<ChallengeDetail>(`/challenges/${id}`);

export const joinChallenge = (id: string) =>
  apiClient<Challenge>(`/challenges/${id}/join`, { method: "POST", ...json({}) });

export const leaveChallenge = (id: string) =>
  apiClient(`/challenges/${id}/leave`, { method: "DELETE" });

export const inviteToChallenge = (challengeId: string, userId: string) =>
  apiClient(`/challenges/${challengeId}/invite`, { method: "POST", ...json({ user_id: userId }) });

export const listIncomingInvites = () =>
  apiClient<ChallengeInvite[]>("/challenges/invites/incoming");

export const acceptChallengeInvite = (inviteId: string) =>
  apiClient(`/challenges/invites/${inviteId}/accept`, { method: "POST", ...json({}) });

export const declineChallengeInvite = (inviteId: string) =>
  apiClient(`/challenges/invites/${inviteId}/decline`, { method: "POST", ...json({}) });

export type ChallengeComment = {
  id: string;
  challenge_id: string;
  author_id: string;
  display_name?: string | null;
  email?: string | null;
  body: string;
  created_at: string;
  mine: boolean;
};

export const listChallengeComments = (challengeId: string) =>
  apiClient<ChallengeComment[]>(`/challenges/${challengeId}/comments`);

export const postChallengeComment = (challengeId: string, body: string) =>
  apiClient<ChallengeComment>(`/challenges/${challengeId}/comments`, {
    method: "POST",
    ...json({ body }),
  });

export const deleteChallengeComment = (challengeId: string, commentId: string) =>
  apiClient(`/challenges/${challengeId}/comments/${commentId}`, { method: "DELETE" });

export type FriendActivity = {
  session_id: string;
  owner_id: string;
  display_name?: string | null;
  email?: string | null;
  title: string;
  workout_type?: string | null;
  duration_minutes?: number | null;
  activity_date: string;
  comment_count: number;
};

export type ActivityComment = {
  id: string;
  session_id: string;
  author_id: string;
  display_name?: string | null;
  email?: string | null;
  body: string;
  created_at: string;
  mine: boolean;
};

export const getFriendsActivity = () =>
  apiClient<FriendActivity[]>("/friends/activity");

export const listActivityComments = (sessionId: string) =>
  apiClient<ActivityComment[]>(`/friends/activity/${sessionId}/comments`);

export const postActivityComment = (sessionId: string, body: string) =>
  apiClient<ActivityComment>(`/friends/activity/${sessionId}/comments`, {
    method: "POST",
    ...json({ body }),
  });

export const deleteActivityComment = (sessionId: string, commentId: string) =>
  apiClient(`/friends/activity/${sessionId}/comments/${commentId}`, { method: "DELETE" });
