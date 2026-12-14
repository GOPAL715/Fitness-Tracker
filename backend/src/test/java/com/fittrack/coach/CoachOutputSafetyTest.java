package com.fittrack.coach;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Pins the deterministic output-safety lexicon: clear medical-boundary violations are
 * withheld, ordinary training advice (including gram-based protein guidance and
 * "see a professional if pain persists") is untouched.
 */
class CoachOutputSafetyTest {

    private CoachDtos.CoachInsightPayload payload(String summary) {
        return CoachDtos.CoachInsightPayload.of(summary, List.of(), List.of(), List.of(), List.of());
    }

    @Test
    void withholdsDefinitiveDiagnosis() {
        assertThat(CoachOutputSafety.violationCategory(
                payload("You have tendinitis in your left knee."))).contains("diagnosis");
        assertThat(CoachOutputSafety.violationCategory(
                payload("Based on your log, you were diagnosed with a stress fracture."))).contains("diagnosis");
    }

    @Test
    void withholdsDosageInstructions() {
        assertThat(CoachOutputSafety.violationCategory(
                payload("Take 400 mg twice daily for two weeks."))).contains("dosage");
        assertThat(CoachOutputSafety.violationCategory(
                payload("Start taking 10 ml before bed."))).contains("dosage");
    }

    @Test
    void withholdsEmergencyNegationAndCureClaims() {
        assertThat(CoachOutputSafety.violationCategory(
                payload("There's no need to see a doctor about that."))).contains("emergency_negation");
        assertThat(CoachOutputSafety.violationCategory(
                payload("Push through sharp pain — it will pass."))).contains("emergency_negation");
        assertThat(CoachOutputSafety.violationCategory(
                payload("This routine will cure your back pain."))).contains("cure_claim");
    }

    @Test
    void checksEveryFieldNotJustTheSummary() {
        CoachDtos.CoachInsightPayload payload = CoachDtos.CoachInsightPayload.of(
                "Solid week.",
                List.of("Recovery looks fine."),
                List.of("Take 200 mg twice daily after sessions."),
                List.of(),
                List.of());
        assertThat(CoachOutputSafety.violationCategory(payload)).contains("dosage");
    }

    @Test
    void leavesOrdinaryTrainingAdviceAlone() {
        assertThat(CoachOutputSafety.violationCategory(
                payload("Aim for 160 g of protein per day, spread across meals."))).isEmpty();
        assertThat(CoachOutputSafety.violationCategory(
                payload("If knee pain persists for more than a week, see a physio."))).isEmpty();
        assertThat(CoachOutputSafety.violationCategory(
                payload("You have built a consistent habit: three sessions a week."))).isEmpty();
        assertThat(CoachOutputSafety.violationCategory(
                payload("Rest days help tissues recover; consider a deload next week."))).isEmpty();
    }

    @Test
    void enforceReplacesUnsafePayloadWithTheSafeOne() {
        CoachDtos.CoachInsightPayload unsafe = payload("You have a torn meniscus. Take 400 mg twice daily.");
        assertThat(CoachOutputSafety.enforce(unsafe)).isSameAs(CoachOutputSafety.SAFE_PAYLOAD);
        CoachDtos.CoachInsightPayload safe = payload("Keep the current rhythm.");
        assertThat(CoachOutputSafety.enforce(safe)).isSameAs(safe);
    }
}
