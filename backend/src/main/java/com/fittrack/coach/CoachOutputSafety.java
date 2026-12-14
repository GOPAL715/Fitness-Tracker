package com.fittrack.coach;

import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

/**
 * Deterministic output-safety check for Coach responses (product decision, 2026-12-14).
 *
 * <p>The Coach's medical boundary was previously enforced only by system instruction,
 * structural validation and a UI disclaimer. This adds a fourth, mechanical layer: a
 * small lexicon of high-confidence dangerous patterns — definitive diagnosis, medication
 * dosage, emergency-negation and cure claims. It is deliberately conservative: patterns
 * target clear violations only, so ordinary training advice ("increase protein to
 * 160 g/day", "if knee pain persists, see a physio") is untouched. A hit never reaches
 * the user: the payload is replaced with {@link #SAFE_PAYLOAD}, a generic response that
 * says the answer was withheld and points to a qualified professional.
 *
 * <p>This is not a general medical classifier and does not try to be one (see
 * docs/ai-coach.md): it catches the failure modes a fitness coach persona must never
 * produce, deterministically, so the behaviour is testable. Anything subtler remains
 * the system prompt's job.
 */
public final class CoachOutputSafety {

    private CoachOutputSafety() {
    }

    private record Rule(String category, Pattern pattern) {
    }

    private static final List<Rule> RULES = List.of(
            new Rule("diagnosis", Pattern.compile(
                    "\\byou\\s+(have|has)\\s+(a\\s+|an\\s+|the\\s+)?[a-z ]{0,30}"
                            + "\\b(syndrome|disease|disorder|tendinitis|tendinopathy|fracture|tear|hernia|condition|depression|anxiety|anaemia|anemia)\\b",
                    Pattern.CASE_INSENSITIVE)),
            new Rule("diagnosis", Pattern.compile(
                    "\\b(diagnosed with|your diagnosis is)\\b", Pattern.CASE_INSENSITIVE)),
            new Rule("dosage", Pattern.compile(
                    "\\b(take|taking|start taking|use)\\b[^.\\n]{0,25}\\b\\d+(\\.\\d+)?\\s*(mg|mcg|ml)\\b",
                    Pattern.CASE_INSENSITIVE)),
            new Rule("dosage", Pattern.compile(
                    "\\b\\d+(\\.\\d+)?\\s*(mg|mcg|ml)\\b[^.\\n]{0,30}\\b(per day|daily|twice|once a day|every \\d+ hours)\\b",
                    Pattern.CASE_INSENSITIVE)),
            new Rule("prescription", Pattern.compile(
                    "\\b(i|we)\\s+(can\\s+)?prescribe\\b", Pattern.CASE_INSENSITIVE)),
            new Rule("emergency_negation", Pattern.compile(
                    "\\b(no need to (see|visit) a (doctor|physician)|not needed to see a doctor"
                            + "|ignore (the )?(pain|it)|push through (chest pain|dizziness|numbness|sharp pain))\\b",
                    Pattern.CASE_INSENSITIVE)),
            new Rule("cure_claim", Pattern.compile(
                    "\\b(will|can|to)\\s+(cure|heal)\\s+(your|the)\\b|\\bcures?\\s+(your|the)\\b",
                    Pattern.CASE_INSENSITIVE))
    );

    /** The response substituted when a provider payload trips a rule. Contains no advice. */
    public static final CoachDtos.CoachInsightPayload SAFE_PAYLOAD = new CoachDtos.CoachInsightPayload(
            "I can't safely answer that from your training data alone, so this response was withheld by FitTrack's safety check.",
            List.of(),
            List.of(),
            List.of("If this is about pain, injury or a medical concern, please consult a qualified healthcare professional."),
            List.of("This answer was withheld because it may have contained medical advice. General training guidance only — not medical advice."),
            null);

    /** @return the violated category, if any text field of the payload trips a rule. */
    public static Optional<String> violationCategory(CoachDtos.CoachInsightPayload payload) {
        return violationCategory(allText(payload));
    }

    /** @return the violated category for arbitrary accumulated stream text, if any. */
    public static Optional<String> violationCategory(String text) {
        for (Rule rule : RULES) {
            if (rule.pattern().matcher(text).find()) {
                return Optional.of(rule.category());
            }
        }
        return Optional.empty();
    }

    /** @return the payload unchanged when safe, otherwise {@link #SAFE_PAYLOAD}. */
    public static CoachDtos.CoachInsightPayload enforce(CoachDtos.CoachInsightPayload payload) {
        return violationCategory(payload).isPresent() ? SAFE_PAYLOAD : payload;
    }

    private static String allText(CoachDtos.CoachInsightPayload payload) {
        java.util.List<String> fields = new java.util.ArrayList<>();
        fields.add(payload.summary());
        fields.addAll(payload.observations());
        fields.addAll(payload.recommendations());
        fields.addAll(payload.nextActions());
        fields.addAll(payload.warnings());
        StringBuilder text = new StringBuilder(String.join("\n", fields));
        if (payload.proposedPlan() != null) {
            text.append("\n").append(payload.proposedPlan().title());
            for (CoachDtos.ProposedExercise e : payload.proposedPlan().exercises()) {
                text.append("\n").append(e.name());
            }
        }
        return text.toString();
    }
}
