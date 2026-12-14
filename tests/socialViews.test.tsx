// @vitest-environment jsdom
/**
 * Friends and Challenges views against a mocked social API module: request lifecycle,
 * search states, challenge creation, leaderboard rendering, invites and join/leave.
 * The backend contract itself is pinned by SocialAcceptanceTest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FriendsView from "../src/views/FriendsView";
import ChallengesView from "../src/views/ChallengesView";
import {
  acceptChallengeInvite, acceptFriendRequest, createChallenge, deleteActivityComment,
  deleteChallengeComment, getChallenge, getFriendsActivity, getFriendsOverview,
  inviteToChallenge, joinChallenge, leaveChallenge, listActivityComments, listChallengeComments,
  listIncomingInvites, listMyChallenges, discoverChallenges,
  postActivityComment, postChallengeComment, searchFriends, sendFriendRequest,
} from "../src/lib/api/socialApi";
import { LocaleProvider } from "../src/lib/i18n";
// Registers every dictionary synchronously so forced-locale renders translate immediately
// (production loads them lazily; see src/lib/i18n.tsx).
import "../src/lib/locales";

vi.mock("../src/lib/api/socialApi", () => ({
  getFriendsOverview: vi.fn(),
  searchFriends: vi.fn(),
  sendFriendRequest: vi.fn(),
  acceptFriendRequest: vi.fn(),
  declineFriendRequest: vi.fn(),
  removeFriend: vi.fn(),
  createChallenge: vi.fn(),
  listMyChallenges: vi.fn(),
  discoverChallenges: vi.fn(),
  getChallenge: vi.fn(),
  joinChallenge: vi.fn(),
  leaveChallenge: vi.fn(),
  inviteToChallenge: vi.fn(),
  listIncomingInvites: vi.fn(),
  acceptChallengeInvite: vi.fn(),
  declineChallengeInvite: vi.fn(),
  listChallengeComments: vi.fn(),
  postChallengeComment: vi.fn(),
  deleteChallengeComment: vi.fn(),
  getFriendsActivity: vi.fn(),
  listActivityComments: vi.fn(),
  postActivityComment: vi.fn(),
  deleteActivityComment: vi.fn(),
}));

const mockOverview = vi.mocked(getFriendsOverview);
const mockSearch = vi.mocked(searchFriends);
const mockSend = vi.mocked(sendFriendRequest);
const mockAccept = vi.mocked(acceptFriendRequest);
const mockMine = vi.mocked(listMyChallenges);
const mockDiscover = vi.mocked(discoverChallenges);
const mockInvites = vi.mocked(listIncomingInvites);
const mockGetChallenge = vi.mocked(getChallenge);
const mockCreate = vi.mocked(createChallenge);
const mockJoin = vi.mocked(joinChallenge);
const mockAcceptInvite = vi.mocked(acceptChallengeInvite);
const mockListComments = vi.mocked(listChallengeComments);
const mockPostComment = vi.mocked(postChallengeComment);
const mockDeleteComment = vi.mocked(deleteChallengeComment);
const mockActivity = vi.mocked(getFriendsActivity);
const mockListActivityComments = vi.mocked(listActivityComments);
const mockPostActivityComment = vi.mocked(postActivityComment);
const mockDeleteActivityComment = vi.mocked(deleteActivityComment);

beforeEach(() => {
  for (const m of [mockOverview, mockSearch, mockSend, mockAccept, mockMine, mockDiscover,
    mockInvites, mockGetChallenge, mockCreate, mockJoin, mockAcceptInvite, vi.mocked(inviteToChallenge), vi.mocked(leaveChallenge),
    mockListComments, mockPostComment, mockDeleteComment,
    mockActivity, mockListActivityComments, mockPostActivityComment, mockDeleteActivityComment]) {
    m.mockReset();
  }
  mockOverview.mockResolvedValue({ friends: [], incoming: [], outgoing: [] });
  mockMine.mockResolvedValue([]);
  mockDiscover.mockResolvedValue([]);
  mockInvites.mockResolvedValue([]);
  mockListComments.mockResolvedValue([]);
  mockActivity.mockResolvedValue([]);
});

afterEach(() => cleanup());

describe("FriendsView", () => {
  it("accepts an incoming request and shows the new friend", async () => {
    mockOverview
      .mockResolvedValueOnce({
        friends: [],
        incoming: [{ request_id: "r1", user_id: "u-a", email: "ana@example.test", display_name: "Ana" }],
        outgoing: [],
      })
      .mockResolvedValue({
        friends: [{ user_id: "u-a", email: "ana@example.test", display_name: "Ana" }],
        incoming: [],
        outgoing: [],
      });
    mockAccept.mockResolvedValue({});

    render(<FriendsView />);
    fireEvent.click(await screen.findByRole("button", { name: /accept/i }));

    expect(mockAccept).toHaveBeenCalledWith("r1");
    expect(await screen.findByText("Ana")).toBeTruthy();
  });

  it("searches by email and sends a request from the result", async () => {
    mockSearch
      .mockResolvedValueOnce([
        { user_id: "u9", email: "xena@example.test", display_name: "Xena", status: "none" },
      ])
      .mockResolvedValue([
        { user_id: "u9", email: "xena@example.test", display_name: "Xena", status: "outgoing", request_id: "r9" },
      ]);
    mockOverview
      .mockResolvedValueOnce({ friends: [], incoming: [], outgoing: [] })
      .mockResolvedValue({
        friends: [],
        incoming: [],
        outgoing: [{ request_id: "r9", user_id: "u9", email: "xena@example.test", display_name: "Xena" }],
      });
    mockSend.mockResolvedValue({ request_id: "r9", status: "pending" });

    render(<FriendsView />);
    fireEvent.change(await screen.findByLabelText(/friend email/i), { target: { value: "xena@example.test" } });
    fireEvent.click(screen.getByRole("button", { name: /^search$/i }));

    fireEvent.click(await screen.findByRole("button", { name: /add friend/i }));
    await waitFor(() => expect(mockSend).toHaveBeenCalledWith("u9"));
    expect(await screen.findByText(/Waiting for Xena to accept/)).toBeTruthy();
  });
});

describe("FriendsView localization", () => {
  it("renders in Hindi under LocaleProvider (3a surfaces)", async () => {
    render(
      <LocaleProvider initialLocale="hi">
        <FriendsView />
      </LocaleProvider>,
    );
    expect(await screen.findByRole("heading", { name: "दोस्त" })).toBeTruthy();
    expect(screen.getByText(/ईमेल से प्रशिक्षण साथी खोजें/)).toBeTruthy();
    expect(screen.getByText(/ईमेल से दोस्त खोजें/)).toBeTruthy();
  });

  it("renders in English by default without a provider", async () => {
    render(<FriendsView />);
    expect(await screen.findByRole("heading", { name: "Friends" })).toBeTruthy();
  });
});

describe("FriendsView activity", () => {
  it("shows a friend's workout and comments on it (post appends, own comments deletable)", async () => {
    mockOverview.mockResolvedValue({
      friends: [{ user_id: "u-b", email: "bea@example.test", display_name: "Bea" }],
      incoming: [], outgoing: [],
    });
    mockActivity.mockResolvedValue([{
      session_id: "s1", owner_id: "u-b", display_name: "Bea", email: "bea@example.test",
      title: "Leg day", workout_type: "Strength", duration_minutes: 40,
      activity_date: "2026-12-05", comment_count: 1,
    }]);
    mockListActivityComments.mockResolvedValue([{
      id: "ac1", session_id: "s1", author_id: "me", display_name: "Sam", email: "sam@example.test",
      body: "Crushed it", created_at: new Date().toISOString(), mine: true,
    }]);
    mockPostActivityComment.mockResolvedValue({
      id: "ac2", session_id: "s1", author_id: "me", display_name: "Sam", email: "sam@example.test",
      body: "Again tomorrow", created_at: new Date().toISOString(), mine: true,
    });
    mockDeleteActivityComment.mockResolvedValue({});

    render(<FriendsView />);
    expect(await screen.findByText(/Bea · Leg day/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /comments on leg day/i }));
    expect(await screen.findByRole("button", { name: /delete comment: crushed it/i })).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/comment on leg day/i), { target: { value: "Again tomorrow" } });
    fireEvent.click(screen.getByRole("button", { name: /^post$/i }));
    await waitFor(() => expect(mockPostActivityComment).toHaveBeenCalledWith("s1", "Again tomorrow"));
    expect(await screen.findByRole("button", { name: /delete comment: again tomorrow/i })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /delete comment: crushed it/i }));
    await waitFor(() => expect(mockDeleteActivityComment).toHaveBeenCalledWith("s1", "ac1"));
    await waitFor(() => expect(screen.queryByRole("button", { name: /delete comment: crushed it/i })).toBeNull());
  });
});

describe("ChallengesView", () => {
  const mineChallenge = {
    id: "c1", creator_id: "me", title: "December Workouts", metric: "WORKOUTS" as const,
    target: 2, starts_on: "2026-12-01", ends_on: "2026-12-31", participant_count: 2,
    joined: true, mine: 1, completed: false, description: null,
  };

  it("renders my challenges with progress and my incoming invites", async () => {
    mockMine.mockResolvedValue([mineChallenge]);
    mockInvites.mockResolvedValue([{
      invite_id: "inv1", challenge_id: "c9", title: "Step Up", metric: "STEPS", target: 10000,
      ends_on: "2026-12-31", invited_by: "u-a", invited_by_name: "Ana", created_at: "2026-12-01T00:00:00Z",
    }]);
    mockAcceptInvite.mockResolvedValue({});

    render(<ChallengesView />);

    expect(await screen.findByText("December Workouts")).toBeTruthy();
    expect(screen.getByText(/1 \/ 2 workouts · 50%/)).toBeTruthy();
    expect(screen.getByText("Step Up")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /accept/i }));
    await waitFor(() => expect(mockAcceptInvite).toHaveBeenCalledWith("inv1"));
  });

  it("opens the leaderboard and invites a friend from the detail view", async () => {
    mockMine.mockResolvedValue([mineChallenge]);
    mockOverview.mockResolvedValue({
      friends: [{ user_id: "u-a", email: "ana@example.test", display_name: "Ana" }],
      incoming: [], outgoing: [],
    });
    mockGetChallenge.mockResolvedValue({
      ...mineChallenge,
      leaderboard: [
        { user_id: "u-a", display_name: "Ana", email: "ana@example.test", me: false, progress: 2, completed: true, joined_at: "2026-12-01T00:00:00Z" },
        { user_id: "me", display_name: "Sam", email: "sam@example.test", me: true, progress: 1, completed: false, joined_at: "2026-12-02T00:00:00Z" },
      ],
    });
    const mockInvite = vi.mocked(inviteToChallenge);
    mockInvite.mockResolvedValue({});

    render(<ChallengesView />);
    fireEvent.click(await screen.findByText("December Workouts"));

    // "Ana" also matches her invite-picker option, so wait on the unique "(you)" row first.
    expect(await screen.findByText(/Sam \(you\)/)).toBeTruthy();
    expect(screen.getAllByText(/Ana/).length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText(/friend to invite/i), { target: { value: "u-a" } });
    fireEvent.click(screen.getByRole("button", { name: /^invite$/i }));
    await waitFor(() => expect(mockInvite).toHaveBeenCalledWith("c1", "u-a"));
  });

  it("creates a challenge and joins a discoverable one", async () => {
    mockDiscover.mockResolvedValue([{
      ...mineChallenge, id: "c2", title: "Step Up", metric: "STEPS", target: 10000,
      joined: false, mine: 0, participant_count: 3,
    }]);
    mockCreate.mockResolvedValue(mineChallenge);
    mockJoin.mockResolvedValue({ ...mineChallenge, id: "c2" });

    render(<ChallengesView />);
    fireEvent.change(await screen.findByPlaceholderText(/december workouts/i), { target: { value: "December Workouts" } });
    fireEvent.change(screen.getByLabelText(/target/i), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/visibility/i), { target: { value: "public" } });
    fireEvent.click(screen.getByRole("button", { name: /create challenge/i }));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({ title: "December Workouts", metric: "WORKOUTS", target: 2, visibility: "public" })
    ));

    fireEvent.click(await screen.findByRole("button", { name: /^join$/i }));
    await waitFor(() => expect(mockJoin).toHaveBeenCalledWith("c2"));
  });

  it("posts and deletes comments in the detail view (delete offered only on own)", async () => {
    mockMine.mockResolvedValue([mineChallenge]);
    mockGetChallenge.mockResolvedValue({ ...mineChallenge, leaderboard: [] });
    mockListComments.mockResolvedValue([
      { id: "cm1", challenge_id: "c1", author_id: "u-a", display_name: "Ana", email: "ana@example.test", body: "Crushed leg day", created_at: "2026-12-05T10:00:00Z", mine: false },
      { id: "cm2", challenge_id: "c1", author_id: "me", display_name: "Sam", email: "sam@example.test", body: "My turn tomorrow", created_at: "2026-12-05T11:00:00Z", mine: true },
    ]);
    mockPostComment.mockResolvedValue({
      id: "cm3", challenge_id: "c1", author_id: "me", display_name: "Sam", email: "sam@example.test",
      body: "New cheer", created_at: new Date().toISOString(), mine: true,
    });
    mockDeleteComment.mockResolvedValue({});

    render(<ChallengesView />);
    fireEvent.click(await screen.findByText("December Workouts"));
    expect(await screen.findByText("Crushed leg day")).toBeTruthy();
    expect(screen.getByText("My turn tomorrow")).toBeTruthy();
    // Ana's comment carries no delete affordance; Sam's does.
    expect(screen.queryByRole("button", { name: /delete comment: crushed leg day/i })).toBeNull();

    fireEvent.change(screen.getByLabelText(/^comment$/i), { target: { value: "New cheer" } });
    fireEvent.click(screen.getByRole("button", { name: /^post$/i }));
    await waitFor(() => expect(mockPostComment).toHaveBeenCalledWith("c1", "New cheer"));
    expect(await screen.findByText("New cheer")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /delete comment: my turn tomorrow/i }));
    await waitFor(() => expect(mockDeleteComment).toHaveBeenCalledWith("c1", "cm2"));
    await waitFor(() => expect(screen.queryByText("My turn tomorrow")).toBeNull());
  });

  it("leaves a challenge from the detail view", async () => {
    mockMine.mockResolvedValue([mineChallenge]);
    mockGetChallenge.mockResolvedValue({ ...mineChallenge, leaderboard: [] });
    const mockLeave = vi.mocked(leaveChallenge);
    mockLeave.mockResolvedValue({});

    render(<ChallengesView />);
    fireEvent.click(await screen.findByText("December Workouts"));
    fireEvent.click(await screen.findByRole("button", { name: /leave challenge/i }));

    await waitFor(() => expect(mockLeave).toHaveBeenCalledWith("c1"));
  });
});
