package com.fittrack.social;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;

/**
 * Friendships and challenges.
 *
 * <p>Friendship state lives on one row per pair (either direction): pending rows are
 * requests, accepted rows are friendships, declined rows are kept so a later re-request
 * revives the pair instead of duplicating it. Every pair lookup checks both directions.
 *
 * <p>Challenges measure existing tracked data over a date window — completed workout
 * sessions, their minutes, or canonical daily steps — computed on read, never stored,
 * so the leaderboard cannot drift from the training log it measures. Challenge reads
 * are participant-only (a non-participant gets the same 404 as a missing challenge);
 * joining is possible by id from the discover list, and invites may only be sent by a
 * participant to their accepted friend.
 *
 * <p>Challenge comments (V26) follow the same rule: only participants may read or
 * post, and a comment may be deleted by its author only — anyone else gets the same
 * 404 as a missing comment, so comment existence is never leaked.
 *
 * <p>Friends' activity comments (V27) apply the identical rule one level out: a
 * completed workout is commentable by its owner and their accepted friends, and the
 * feed lists only friends' sessions — never a stranger's, never in a way that
 * reveals who trains when to accounts outside the friendship.
 */
@Service
public class SocialService {

    private final JdbcTemplate jdbc;

    public SocialService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    // ------------------------------------------------------------------ profiles

    private Map<String, Object> profileOf(UUID userId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select u.id, u.email, p.display_name from app_users u "
                        + "left join fitness_profile p on p.user_id=u.id where u.id=CAST(? AS uuid)", userId);
        if (rows.isEmpty()) return null;
        Map<String, Object> row = new LinkedHashMap<>(rows.get(0));
        Object display = row.get("display_name");
        if (display == null || String.valueOf(display).isBlank()) {
            String email = String.valueOf(row.get("email"));
            row.put("display_name", email.contains("@") ? email.substring(0, email.indexOf('@')) : email);
        }
        return row;
    }

    private boolean userExists(UUID userId) {
        Integer n = jdbc.queryForObject("select count(*) from app_users where id=CAST(? AS uuid)", Integer.class, userId);
        return n != null && n > 0;
    }

    private Map<String, Object> pairRow(UUID a, UUID b) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from friendships where (requester_id=CAST(? AS uuid) and addressee_id=CAST(? AS uuid))"
                        + " or (requester_id=CAST(? AS uuid) and addressee_id=CAST(? AS uuid)) limit 1", a, b, b, a);
        return rows.isEmpty() ? null : rows.get(0);
    }

    private static UUID uuidOf(Object v) {
        return v instanceof UUID u ? u : UUID.fromString(String.valueOf(v));
    }

    // ------------------------------------------------------------------ friends

    public Map<String, Object> overview(UUID user) {
        List<Map<String, Object>> friends = jdbc.queryForList(
                "select case when f.requester_id=CAST(? AS uuid) then f.addressee_id else f.requester_id end as other_id"
                        + " from friendships f where f.status='accepted'"
                        + " and (f.requester_id=CAST(? AS uuid) or f.addressee_id=CAST(? AS uuid))"
                        + " order by f.updated_at desc", user, user, user);
        List<Map<String, Object>> incoming = jdbc.queryForList(
                "select f.id as request_id, f.requester_id as user_id from friendships f"
                        + " where f.addressee_id=CAST(? AS uuid) and f.status='pending' order by f.created_at desc", user);
        List<Map<String, Object>> outgoing = jdbc.queryForList(
                "select f.id as request_id, f.addressee_id as user_id from friendships f"
                        + " where f.requester_id=CAST(? AS uuid) and f.status='pending' order by f.created_at desc", user);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("friends", friends.stream().map(r -> refOf(uuidOf(r.get("other_id")))).toList());
        result.put("incoming", incoming.stream().map(r -> withRequestId(r)).toList());
        result.put("outgoing", outgoing.stream().map(r -> withRequestId(r)).toList());
        return result;
    }

    /** Public identity shape used by every friend list: user_id + display fields, never more. */
    private Map<String, Object> refOf(UUID userId) {
        Map<String, Object> profile = profileOf(userId);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("user_id", userId);
        if (profile != null) {
            out.put("email", profile.get("email"));
            out.put("display_name", profile.get("display_name"));
        }
        return out;
    }

    private Map<String, Object> withRequestId(Map<String, Object> row) {
        Map<String, Object> out = refOf(uuidOf(row.get("user_id")));
        out.put("request_id", row.get("request_id"));
        return out;
    }

    /**
     * Exact-match search by email (the caller must already know the address), so the
     * endpoint cannot be walked to enumerate accounts. Reports the relationship state
     * from the caller's side so the UI can offer the right action.
     */
    public List<Map<String, Object>> searchByEmail(UUID user, String email) {
        if (email == null || email.isBlank()) return List.of();
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select u.id, u.email, p.display_name from app_users u "
                        + "left join fitness_profile p on p.user_id=u.id "
                        + "where lower(u.email)=lower(btrim(?)) and u.id<>CAST(? AS uuid)", email, user);
        return rows.stream().map(row -> {
            UUID other = uuidOf(row.get("id"));
            Map<String, Object> pair = pairRow(user, other);
            String status = "none";
            if (pair != null) {
                if ("accepted".equals(pair.get("status"))) status = "friends";
                else if ("pending".equals(pair.get("status"))) {
                    status = user.equals(uuidOf(pair.get("requester_id"))) ? "outgoing" : "incoming";
                }
            }
            Map<String, Object> out = new LinkedHashMap<>();
            out.put("user_id", other);
            out.put("email", row.get("email"));
            Object display = row.get("display_name");
            out.put("display_name", display == null || String.valueOf(display).isBlank()
                    ? String.valueOf(row.get("email")).split("@")[0] : display);
            out.put("status", status);
            if (pair != null && "pending".equals(pair.get("status"))) {
                out.put("request_id", uuidOf(pair.get("id")));
            }
            return out;
        }).toList();
    }

    @Transactional
    public Map<String, Object> sendRequest(UUID from, UUID to) {
        if (from.equals(to)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot friend yourself");
        }
        if (!userExists(to)) {
            throw new NoSuchElementException("User not found");
        }
        Map<String, Object> pair = pairRow(from, to);
        if (pair != null) {
            String status = String.valueOf(pair.get("status"));
            if ("accepted".equals(status) || "pending".equals(status)) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "accepted".equals(status) ? "You are already friends" : "A friend request is already pending");
            }
            // Declined before: revive the same row in the new direction.
            jdbc.update("update friendships set requester_id=CAST(? AS uuid), addressee_id=CAST(? AS uuid),"
                    + " status='pending', updated_at=now() where id=CAST(? AS uuid)", from, to, uuidOf(pair.get("id")));
            return Map.of("request_id", uuidOf(pair.get("id")), "status", "pending");
        }
        UUID id = UUID.randomUUID();
        jdbc.update("insert into friendships(id,requester_id,addressee_id,status) values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),'pending')",
                id, from, to);
        return Map.of("request_id", id, "status", "pending");
    }

    @Transactional
    public Map<String, Object> respond(UUID user, UUID requestId, boolean accept) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from friendships where id=CAST(? AS uuid) and addressee_id=CAST(? AS uuid)", requestId, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Friend request not found");
        Map<String, Object> row = rows.get(0);
        if (!"pending".equals(row.get("status"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This request has already been answered");
        }
        String status = accept ? "accepted" : "declined";
        jdbc.update("update friendships set status=?, updated_at=now() where id=CAST(? AS uuid)", status, requestId);
        return Map.of("request_id", requestId, "status", status);
    }

    public Map<String, Object> removeFriend(UUID user, UUID other) {
        Map<String, Object> pair = pairRow(user, other);
        if (pair == null) throw new NoSuchElementException("Friendship not found");
        jdbc.update("delete from friendships where id=CAST(? AS uuid)", uuidOf(pair.get("id")));
        return Map.of("removed", true);
    }

    public boolean areFriends(UUID a, UUID b) {
        Map<String, Object> pair = pairRow(a, b);
        return pair != null && "accepted".equals(pair.get("status"));
    }

    // ------------------------------------------------------------------ challenges

    private List<Map<String, Object>> participantIds(UUID challengeId) {
        return jdbc.queryForList(
                "select user_id, joined_at from challenge_participants where challenge_id=CAST(? AS uuid) order by joined_at",
                challengeId);
    }

    private boolean isParticipant(UUID challengeId, UUID user) {
        Integer n = jdbc.queryForObject(
                "select count(*) from challenge_participants where challenge_id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                Integer.class, challengeId, user);
        return n != null && n > 0;
    }

    private Map<String, Object> challengeRow(UUID challengeId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from challenges where id=CAST(? AS uuid)", challengeId);
        if (rows.isEmpty()) throw new NoSuchElementException("Challenge not found");
        return rows.get(0);
    }

    /** Progress inside the window, capped at today: future-dated activity cannot inflate a standing. */
    private BigDecimal progressOf(UUID userId, Map<String, Object> challenge) {
        LocalDate starts = ((java.sql.Date) challenge.get("starts_on")).toLocalDate();
        LocalDate ends = ((java.sql.Date) challenge.get("ends_on")).toLocalDate();
        LocalDate through = ends.isAfter(LocalDate.now(ZoneOffset.UTC)) ? LocalDate.now(ZoneOffset.UTC) : ends;
        String metric = String.valueOf(challenge.get("metric"));
        BigDecimal value = switch (metric) {
            case "WORKOUTS" -> jdbc.queryForObject(
                    "select count(*)::numeric from workout_sessions where user_id=CAST(? AS uuid) and completed"
                            + " and session_date between ? and ?", BigDecimal.class, userId, starts, through);
            case "MINUTES" -> jdbc.queryForObject(
                    "select coalesce(sum(duration_minutes),0)::numeric from workout_sessions where user_id=CAST(? AS uuid)"
                            + " and completed and session_date between ? and ?", BigDecimal.class, userId, starts, through);
            case "STEPS" -> jdbc.queryForList(
                    "select coalesce(sum(steps),0) as total from v_daily_metrics_canonical"
                            + " where user_id=CAST(? AS uuid) and metric_date between ? and ?", userId, starts, through)
                    .stream().findFirst().map(r -> toDecimal(r.get("total"))).orElse(BigDecimal.ZERO);
            default -> BigDecimal.ZERO;
        };
        return value == null ? BigDecimal.ZERO : value;
    }

    private static BigDecimal toDecimal(Object v) {
        if (v == null) return BigDecimal.ZERO;
        if (v instanceof BigDecimal b) return b;
        if (v instanceof Number n) return new BigDecimal(n.toString());
        return new BigDecimal(String.valueOf(v));
    }

    private Map<String, Object> challengeView(Map<String, Object> row, UUID viewer) {
        UUID id = uuidOf(row.get("id"));
        BigDecimal target = toDecimal(row.get("target"));
        BigDecimal progress = isParticipant(id, viewer) ? progressOf(viewer, row) : BigDecimal.ZERO;
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put("creator_id", row.get("creator_id"));
        out.put("title", row.get("title"));
        out.put("description", row.get("description"));
        out.put("metric", row.get("metric"));
        out.put("visibility", row.get("visibility") == null ? "private" : row.get("visibility"));
        out.put("target", target);
        out.put("starts_on", String.valueOf(row.get("starts_on")));
        out.put("ends_on", String.valueOf(row.get("ends_on")));
        out.put("participant_count", participantIds(id).size());
        out.put("joined", isParticipant(id, viewer));
        out.put("mine", progress);
        out.put("completed", progress.compareTo(target) >= 0);
        return out;
    }

    @Transactional
    public Map<String, Object> createChallenge(UUID creator, String title, String description,
                                               String metric, BigDecimal target, String visibility,
                                               LocalDate startsOn, LocalDate endsOn) {
        if (!"WORKOUTS".equals(metric) && !"MINUTES".equals(metric) && !"STEPS".equals(metric)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "metric must be WORKOUTS, MINUTES or STEPS");
        }
        // V37: visibility is opt-in. Anything absent is private; an unrecognised value is a client
        // error rather than silently defaulting, so a mistyped "Public" cannot surprise the creator.
        String vis = visibility == null || visibility.isBlank() ? "private" : visibility;
        if (!"private".equals(vis) && !"public".equals(vis)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "visibility must be private or public");
        }
        if (target == null || target.signum() <= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "target must be greater than zero");
        }
        LocalDate starts = startsOn == null ? LocalDate.now(ZoneOffset.UTC) : startsOn;
        LocalDate ends = endsOn == null ? starts.plusDays(7) : endsOn;
        if (ends.isBefore(starts)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "ends_on must not be before starts_on");
        }
        UUID id = UUID.randomUUID();
        jdbc.update("insert into challenges(id,creator_id,title,description,metric,target,visibility,starts_on,ends_on)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),?,?,?,?,?,?,?)",
                id, creator, title, description, metric, target, vis, starts, ends);
        jdbc.update("insert into challenge_participants(challenge_id,user_id) values (CAST(? AS uuid),CAST(? AS uuid))",
                id, creator);
        return challengeView(challengeRow(id), creator);
    }

    public List<Map<String, Object>> myChallenges(UUID user) {
        return jdbc.queryForList(
                "select c.* from challenges c join challenge_participants p on p.challenge_id=c.id"
                        + " where p.user_id=CAST(? AS uuid) order by c.created_at desc", user)
                .stream().map(row -> challengeView(row, user)).toList();
    }

    public List<Map<String, Object>> discoverable(UUID user) {
        // V37: discover lists only challenges their creator explicitly made public. A private
        // challenge is reachable only to participants and invitees, exactly as before.
        return jdbc.queryForList(
                "select c.* from challenges c where c.visibility='public' and not exists"
                        + " (select 1 from challenge_participants p where p.challenge_id=c.id and p.user_id=CAST(? AS uuid))"
                        + " order by c.created_at desc limit 50", user)
                .stream().map(row -> challengeView(row, user)).toList();
    }

    public Map<String, Object> detail(UUID challengeId, UUID viewer) {
        Map<String, Object> row = challengeRow(challengeId);
        if (!isParticipant(challengeId, viewer)) {
            throw new NoSuchElementException("Challenge not found");
        }
        Map<String, Object> out = challengeView(row, viewer);
        BigDecimal target = toDecimal(row.get("target"));
        List<Map<String, Object>> board = participantIds(challengeId).stream().map(p -> {
            UUID uid = uuidOf(p.get("user_id"));
            BigDecimal progress = progressOf(uid, row);
            Map<String, Object> entry = new LinkedHashMap<>();
            Map<String, Object> profile = profileOf(uid);
            entry.put("user_id", uid);
            entry.put("display_name", profile == null ? null : profile.get("display_name"));
            entry.put("email", profile == null ? null : profile.get("email"));
            entry.put("me", uid.equals(viewer));
            entry.put("progress", progress);
            entry.put("completed", progress.compareTo(target) >= 0);
            entry.put("joined_at", String.valueOf(p.get("joined_at")));
            return entry;
        }).sorted((a, b) -> {
            int byProgress = toDecimal(b.get("progress")).compareTo(toDecimal(a.get("progress")));
            return byProgress != 0 ? byProgress : String.valueOf(a.get("joined_at")).compareTo(String.valueOf(b.get("joined_at")));
        }).toList();
        out.put("leaderboard", board);
        return out;
    }

    @Transactional
    public Map<String, Object> join(UUID challengeId, UUID user) {
        Map<String, Object> row = challengeRow(challengeId);
        if (isParticipant(challengeId, user)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "You are already in this challenge");
        }
        // Join-by-id is the public path. A private challenge answers 404 to a non-participant,
        // the same as a missing one; joining it happens through an accepted invite instead.
        if (!"public".equals(row.get("visibility"))) {
            throw new NoSuchElementException("Challenge not found");
        }
        jdbc.update("insert into challenge_participants(challenge_id,user_id) values (CAST(? AS uuid),CAST(? AS uuid))",
                challengeId, user);
        return challengeView(row, user);
    }

    public Map<String, Object> leave(UUID challengeId, UUID user) {
        challengeRow(challengeId);
        int removed = jdbc.update("delete from challenge_participants where challenge_id=CAST(? AS uuid) and user_id=CAST(? AS uuid)",
                challengeId, user);
        if (removed == 0) throw new NoSuchElementException("Challenge not found");
        return Map.of("left", true);
    }

    @Transactional
    public Map<String, Object> invite(UUID challengeId, UUID inviter, UUID invitee) {
        challengeRow(challengeId);
        if (!isParticipant(challengeId, inviter)) {
            throw new NoSuchElementException("Challenge not found");
        }
        if (inviter.equals(invitee)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You cannot invite yourself");
        }
        if (!userExists(invitee)) {
            throw new NoSuchElementException("User not found");
        }
        if (isParticipant(challengeId, invitee)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "That user is already in this challenge");
        }
        if (!areFriends(inviter, invitee)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "You can only invite your friends");
        }
        Integer pending = jdbc.queryForObject(
                "select count(*) from challenge_invites where challenge_id=CAST(? AS uuid) and invitee_id=CAST(? AS uuid) and status='pending'",
                Integer.class, challengeId, invitee);
        if (pending != null && pending > 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "An invitation is already pending for that user");
        }
        UUID id = UUID.randomUUID();
        jdbc.update("insert into challenge_invites(id,challenge_id,invitee_id,invited_by)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid))"
                        + " on conflict (challenge_id, invitee_id) do update set invited_by=excluded.invited_by, status='pending', created_at=now()",
                id, challengeId, invitee, inviter);
        // On revive the pre-existing row keeps its id; return the persisted one.
        UUID persisted = jdbc.queryForObject(
                "select id from challenge_invites where challenge_id=CAST(? AS uuid) and invitee_id=CAST(? AS uuid)",
                UUID.class, challengeId, invitee);
        return Map.of("invite_id", persisted, "status", "pending");
    }

    public List<Map<String, Object>> incomingInvites(UUID user) {
        return jdbc.queryForList(
                "select i.id as invite_id, i.challenge_id, i.invited_by, i.created_at,"
                        + " c.title, c.metric, c.target, c.ends_on"
                        + " from challenge_invites i join challenges c on c.id=i.challenge_id"
                        + " where i.invitee_id=CAST(? AS uuid) and i.status='pending' order by i.created_at desc", user)
                .stream().map(row -> {
                    Map<String, Object> out = new LinkedHashMap<>(row);
                    Map<String, Object> inviter = profileOf(uuidOf(row.get("invited_by")));
                    out.put("invited_by_name", inviter == null ? null : inviter.get("display_name"));
                    out.put("ends_on", String.valueOf(row.get("ends_on")));
                    return out;
                }).toList();
    }

    // ------------------------------------------------------------------ comments

    /** Participant gate shared by every comment route: missing challenge and non-participant both 404. */
    private void requireParticipant(UUID challengeId, UUID user) {
        challengeRow(challengeId);
        if (!isParticipant(challengeId, user)) {
            throw new NoSuchElementException("Challenge not found");
        }
    }

    private Map<String, Object> commentView(Map<String, Object> row, UUID viewer, String scopeKey) {
        UUID authorId = uuidOf(row.get("author_id"));
        Map<String, Object> profile = profileOf(authorId);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", row.get("id"));
        out.put(scopeKey, row.get(scopeKey));
        out.put("author_id", authorId);
        out.put("display_name", profile == null ? null : profile.get("display_name"));
        out.put("email", profile == null ? null : profile.get("email"));
        out.put("body", row.get("body"));
        out.put("created_at", String.valueOf(row.get("created_at")));
        out.put("mine", authorId.equals(viewer));
        return out;
    }

    public List<Map<String, Object>> listComments(UUID challengeId, UUID viewer) {
        requireParticipant(challengeId, viewer);
        return jdbc.queryForList(
                "select * from challenge_comments where challenge_id=CAST(? AS uuid)"
                        + " order by created_at asc, id asc", challengeId)
                .stream().map(row -> commentView(row, viewer, "challenge_id")).toList();
    }

    @Transactional
    public Map<String, Object> addComment(UUID challengeId, UUID author, String body) {
        requireParticipant(challengeId, author);
        checkCommentBody(body);
        String trimmed = body.trim();
        UUID id = UUID.randomUUID();
        jdbc.update("insert into challenge_comments(id,challenge_id,author_id,body)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),?)",
                id, challengeId, author, trimmed);
        Map<String, Object> row = jdbc.queryForList(
                "select * from challenge_comments where id=CAST(? AS uuid)", id).get(0);
        return commentView(row, author, "challenge_id");
    }

    @Transactional
    public Map<String, Object> deleteComment(UUID challengeId, UUID user, UUID commentId) {
        requireParticipant(challengeId, user);
        int removed = jdbc.update("delete from challenge_comments where id=CAST(? AS uuid)"
                        + " and challenge_id=CAST(? AS uuid) and author_id=CAST(? AS uuid)",
                commentId, challengeId, user);
        if (removed == 0) throw new NoSuchElementException("Comment not found");
        return Map.of("deleted", true);
    }

    // ------------------------------------------------------- friends' activity + comments

    /**
     * Recent completed workouts of the viewer's accepted friends, newest first
     * (20 is enough for a feed; older activity stays on each owner's History).
     * Legacy sessions may have a NULL session_date; their creation date stands in.
     */
    public List<Map<String, Object>> friendsActivity(UUID viewer) {
        return jdbc.queryForList(
                "select s.id as session_id, s.user_id as owner_id, s.title, s.workout_type,"
                        + " s.duration_minutes,"
                        + " coalesce(s.session_date, cast(s.created_at as date)) as activity_date,"
                        + " (select count(*) from activity_comments c where c.session_id=s.id) as comment_count"
                        + " from workout_sessions s where s.completed"
                        + " and exists (select 1 from friendships f where f.status='accepted'"
                        + " and ((f.requester_id=CAST(? AS uuid) and f.addressee_id=s.user_id)"
                        + " or (f.addressee_id=CAST(? AS uuid) and f.requester_id=s.user_id)))"
                        + " order by coalesce(s.session_date, cast(s.created_at as date)) desc, s.created_at desc"
                        + " limit 20", viewer, viewer)
                .stream().map(row -> {
                    UUID ownerId = uuidOf(row.get("owner_id"));
                    Map<String, Object> profile = profileOf(ownerId);
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("session_id", row.get("session_id"));
                    out.put("owner_id", ownerId);
                    out.put("display_name", profile == null ? null : profile.get("display_name"));
                    out.put("email", profile == null ? null : profile.get("email"));
                    String title = row.get("title") == null ? null : String.valueOf(row.get("title"));
                    out.put("title", title == null || title.isBlank()
                            ? (row.get("workout_type") == null ? "Workout" : String.valueOf(row.get("workout_type")))
                            : title);
                    out.put("workout_type", row.get("workout_type"));
                    out.put("duration_minutes", row.get("duration_minutes"));
                    out.put("activity_date", String.valueOf(row.get("activity_date")));
                    out.put("comment_count", row.get("comment_count"));
                    return out;
                }).toList();
    }

    /** Access gate for one activity item: the owner, or an accepted friend of the owner. */
    private void requireActivityAccess(UUID sessionId, UUID viewer) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select user_id from workout_sessions where id=CAST(? AS uuid)", sessionId);
        if (rows.isEmpty()) throw new NoSuchElementException("Activity not found");
        UUID ownerId = uuidOf(rows.get(0).get("user_id"));
        if (!viewer.equals(ownerId) && !areFriends(viewer, ownerId)) {
            throw new NoSuchElementException("Activity not found");
        }
    }

    private void checkCommentBody(String body) {
        String trimmed = body == null ? "" : body.trim();
        if (trimmed.isEmpty() || trimmed.length() > 1000) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "A comment must be between 1 and 1000 characters");
        }
    }

    public List<Map<String, Object>> listActivityComments(UUID sessionId, UUID viewer) {
        requireActivityAccess(sessionId, viewer);
        return jdbc.queryForList(
                "select * from activity_comments where session_id=CAST(? AS uuid)"
                        + " order by created_at asc, id asc", sessionId)
                .stream().map(row -> commentView(row, viewer, "session_id")).toList();
    }

    @Transactional
    public Map<String, Object> addActivityComment(UUID sessionId, UUID author, String body) {
        requireActivityAccess(sessionId, author);
        checkCommentBody(body);
        UUID id = UUID.randomUUID();
        jdbc.update("insert into activity_comments(id,session_id,author_id,body)"
                        + " values (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS uuid),?)",
                id, sessionId, author, body.trim());
        Map<String, Object> row = jdbc.queryForList(
                "select * from activity_comments where id=CAST(? AS uuid)", id).get(0);
        return commentView(row, author, "session_id");
    }

    @Transactional
    public Map<String, Object> deleteActivityComment(UUID sessionId, UUID user, UUID commentId) {
        requireActivityAccess(sessionId, user);
        int removed = jdbc.update("delete from activity_comments where id=CAST(? AS uuid)"
                        + " and session_id=CAST(? AS uuid) and author_id=CAST(? AS uuid)",
                commentId, sessionId, user);
        if (removed == 0) throw new NoSuchElementException("Comment not found");
        return Map.of("deleted", true);
    }

    @Transactional
    public Map<String, Object> respondInvite(UUID user, UUID inviteId, boolean accept) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "select * from challenge_invites where id=CAST(? AS uuid) and invitee_id=CAST(? AS uuid)", inviteId, user);
        if (rows.isEmpty()) throw new NoSuchElementException("Invitation not found");
        Map<String, Object> invite = rows.get(0);
        if (!"pending".equals(invite.get("status"))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "This invitation has already been answered");
        }
        UUID challengeId = uuidOf(invite.get("challenge_id"));
        String status = accept ? "accepted" : "declined";
        jdbc.update("update challenge_invites set status=? where id=CAST(? AS uuid)", status, inviteId);
        if (accept) {
            jdbc.update("insert into challenge_participants(challenge_id,user_id) values (CAST(? AS uuid),CAST(? AS uuid))"
                    + " on conflict (challenge_id, user_id) do nothing", challengeId, user);
        }
        return Map.of("invite_id", inviteId, "status", status, "challenge_id", challengeId);
    }
}
