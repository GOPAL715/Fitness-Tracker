package com.fittrack.social;

import com.fasterxml.jackson.databind.PropertyNamingStrategies;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Friends and challenges API. All routes are authenticated (anyRequest in SecurityConfig);
 * ownership/state rules live in {@link SocialService}.
 */
@RestController
@RequestMapping("/api/v1")
public class SocialController {

    private final SocialService service;

    public SocialController(SocialService service) {
        this.service = service;
    }

    private static UUID owner(String principal) {
        if (principal == null || principal.isBlank()) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
        try {
            return UUID.fromString(principal);
        } catch (IllegalArgumentException e) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Authentication required");
        }
    }

    // ------------------------------------------------------------------ friends

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record FriendRequestBody(@NotNull UUID addresseeId) {}

    @GetMapping("/friends")
    public Map<String, Object> overview(@AuthenticationPrincipal String user) {
        return service.overview(owner(user));
    }

    @GetMapping("/friends/search")
    public List<Map<String, Object>> search(@RequestParam String email,
                                            @AuthenticationPrincipal String user) {
        return service.searchByEmail(owner(user), email);
    }

    @PostMapping("/friends/requests")
    public Map<String, Object> sendRequest(@Valid @RequestBody FriendRequestBody body,
                                           @AuthenticationPrincipal String user) {
        return service.sendRequest(owner(user), body.addresseeId());
    }

    @PostMapping("/friends/requests/{id}/accept")
    public Map<String, Object> accept(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.respond(owner(user), id, true);
    }

    @PostMapping("/friends/requests/{id}/decline")
    public Map<String, Object> decline(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.respond(owner(user), id, false);
    }

    @DeleteMapping("/friends/{userId}")
    public Map<String, Object> remove(@PathVariable UUID userId, @AuthenticationPrincipal String user) {
        return service.removeFriend(owner(user), userId);
    }

    // ------------------------------------------------------------------ challenges

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record CreateChallengeRequest(
            @NotBlank @Size(max = 160) String title,
            @Size(max = 2000) String description,
            @NotBlank @Pattern(regexp = "WORKOUTS|MINUTES|STEPS") String metric,
            @NotNull @Positive BigDecimal target,
            @Pattern(regexp = "private|public") String visibility,
            LocalDate startsOn,
            LocalDate endsOn) {}

    @JsonNaming(PropertyNamingStrategies.SnakeCaseStrategy.class)
    public record InviteBody(@NotNull UUID userId) {}

    @PostMapping("/challenges")
    public Map<String, Object> createChallenge(@Valid @RequestBody CreateChallengeRequest body,
                                               @AuthenticationPrincipal String user) {
        return service.createChallenge(owner(user), body.title(), body.description(), body.metric(),
                body.target(), body.visibility(), body.startsOn(), body.endsOn());
    }

    @GetMapping("/challenges")
    public List<Map<String, Object>> myChallenges(@AuthenticationPrincipal String user) {
        return service.myChallenges(owner(user));
    }

    @GetMapping("/challenges/discover")
    public List<Map<String, Object>> discover(@AuthenticationPrincipal String user) {
        return service.discoverable(owner(user));
    }

    @GetMapping("/challenges/{id}")
    public Map<String, Object> detail(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.detail(id, owner(user));
    }

    @PostMapping("/challenges/{id}/join")
    public Map<String, Object> join(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.join(id, owner(user));
    }

    @DeleteMapping("/challenges/{id}/leave")
    public Map<String, Object> leave(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.leave(id, owner(user));
    }

    @PostMapping("/challenges/{id}/invite")
    public Map<String, Object> invite(@PathVariable UUID id, @Valid @RequestBody InviteBody body,
                                      @AuthenticationPrincipal String user) {
        return service.invite(id, owner(user), body.userId());
    }

    @GetMapping("/challenges/invites/incoming")
    public List<Map<String, Object>> incomingInvites(@AuthenticationPrincipal String user) {
        return service.incomingInvites(owner(user));
    }

    @PostMapping("/challenges/invites/{id}/accept")
    public Map<String, Object> acceptInvite(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.respondInvite(owner(user), id, true);
    }

    // ------------------------------------------------------------------ challenge comments

    public record CommentBody(@NotBlank @Size(max = 1000) String body) {}

    @GetMapping("/challenges/{id}/comments")
    public List<Map<String, Object>> comments(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.listComments(id, owner(user));
    }

    @PostMapping("/challenges/{id}/comments")
    public Map<String, Object> addComment(@PathVariable UUID id, @Valid @RequestBody CommentBody body,
                                          @AuthenticationPrincipal String user) {
        return service.addComment(id, owner(user), body.body());
    }

    @DeleteMapping("/challenges/{id}/comments/{commentId}")
    public Map<String, Object> deleteComment(@PathVariable UUID id, @PathVariable UUID commentId,
                                             @AuthenticationPrincipal String user) {
        return service.deleteComment(id, owner(user), commentId);
    }

    // ------------------------------------------------------- friends' activity + comments

    @GetMapping("/friends/activity")
    public List<Map<String, Object>> friendsActivity(@AuthenticationPrincipal String user) {
        return service.friendsActivity(owner(user));
    }

    @GetMapping("/friends/activity/{sessionId}/comments")
    public List<Map<String, Object>> activityComments(@PathVariable UUID sessionId,
                                                      @AuthenticationPrincipal String user) {
        return service.listActivityComments(sessionId, owner(user));
    }

    @PostMapping("/friends/activity/{sessionId}/comments")
    public Map<String, Object> addActivityComment(@PathVariable UUID sessionId,
                                                  @Valid @RequestBody CommentBody body,
                                                  @AuthenticationPrincipal String user) {
        return service.addActivityComment(sessionId, owner(user), body.body());
    }

    @DeleteMapping("/friends/activity/{sessionId}/comments/{commentId}")
    public Map<String, Object> deleteActivityComment(@PathVariable UUID sessionId,
                                                     @PathVariable UUID commentId,
                                                     @AuthenticationPrincipal String user) {
        return service.deleteActivityComment(sessionId, owner(user), commentId);
    }

    @PostMapping("/challenges/invites/{id}/decline")
    public Map<String, Object> declineInvite(@PathVariable UUID id, @AuthenticationPrincipal String user) {
        return service.respondInvite(owner(user), id, false);
    }
}
