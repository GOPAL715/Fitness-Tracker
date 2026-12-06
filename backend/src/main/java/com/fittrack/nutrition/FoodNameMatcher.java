package com.fittrack.nutrition;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/**
 * Conservative, deterministic matching of a food name detected by a vision model to the catalog.
 *
 * <p>Nutrition is per 100 g, so a confident wrong match is worse than no match: the user can pick a
 * food in the review UI, but a silently chosen "brown rice" for "rice" would store the wrong energy
 * for every gram. This matcher therefore only auto-resolves when the match is unique and when no
 * nutrition-significant qualifier was guessed.
 *
 * <p>The same rules are used by the browser ({@code src/lib/foodMatch.ts}) so the two sides cannot
 * disagree about which food a name refers to.
 */
public final class FoodNameMatcher {
    /** Presentation/portion words that do not change nutrition per 100 g. */
    private static final Set<String> FORM_WORDS =
            Set.of("slice", "sliced", "piece", "pieces", "chopped", "diced", "mashed");

    /** Descriptors that change the food or its macros; never guess one that the query omitted. */
    private static final Set<String> SIGNIFICANT =
            Set.of("white", "brown", "whole", "wheat", "plain", "nonfat", "lowfat", "skim",
                    "dried", "fried", "grilled", "roasted", "boiled", "steamed", "cooked",
                    "enriched", "unenriched", "salted", "sweetened", "ground", "instant",
                    "powder", "reduced", "calorie");

    /** Harmless catalog descriptors allowed to be present only on the catalog side. */
    private static final Set<String> BENIGN =
            Set.of("raw", "fresh", "ripe", "frozen", "canned", "drained", "juice", "pack",
                    "with", "without", "skin", "all", "commercial", "varieties", "seedless");

    private FoodNameMatcher() { }

    /** A catalog row offered as a match candidate. */
    public record Candidate(UUID id, String name) { }

    static String normalize(String name) {
        if (name == null) return "";
        return name.toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9 ]", " ")
                .replaceAll("\\s+", " ")
                .trim();
    }

    /** Singularise and drop form words, but keep every nutrition-significant qualifier. */
    static String canonical(String normalized) {
        List<String> words = new ArrayList<>();
        for (String word : normalized.split(" ")) {
            if (word.isEmpty()) continue;
            if (word.length() > 3 && word.endsWith("ies")) word = word.substring(0, word.length() - 3) + "y";
            else if (word.length() > 3 && word.endsWith("s") && !word.endsWith("ss"))
                word = word.substring(0, word.length() - 1);
            // "slices" singularises to "slice"; drop form words after singularising too.
            if (FORM_WORDS.contains(word)) continue;
            words.add(word);
        }
        return String.join(" ", words);
    }

    static Set<String> tokens(String canonical) {
        return Arrays.stream(canonical.split(" ")).filter(s -> !s.isEmpty())
                .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));
    }

    /**
     * Returns the catalog id when the name resolves unambiguously, otherwise {@code null}.
     */
    public static UUID match(String name, List<Candidate> catalog) {
        String queryCanonical = canonical(normalize(name));
        if (queryCanonical.isEmpty() || catalog == null || catalog.isEmpty()) return null;

        List<Candidate> exact = new ArrayList<>();
        for (Candidate candidate : catalog) {
            if (canonical(normalize(candidate.name())).equals(queryCanonical)) exact.add(candidate);
        }
        if (exact.size() == 1) return exact.get(0).id();
        if (exact.size() > 1) return null; // same canonical name, different nutrition: never guess

        Set<String> query = tokens(queryCanonical);
        int bestExtras = Integer.MAX_VALUE;
        List<Candidate> best = new ArrayList<>();
        for (Candidate candidate : catalog) {
            Set<String> candidateTokens = tokens(canonical(normalize(candidate.name())));
            if (candidateTokens.isEmpty() || !candidateTokens.containsAll(query)) continue;
            List<String> extras = new ArrayList<>(candidateTokens);
            extras.removeAll(query);
            boolean safe = extras.stream().allMatch(BENIGN::contains)
                    && extras.stream().noneMatch(SIGNIFICANT::contains);
            if (!safe) continue;
            int count = extras.size();
            if (count < bestExtras) { bestExtras = count; best.clear(); best.add(candidate); }
            else if (count == bestExtras) best.add(candidate);
        }
        // One token queries are only resolved when the single extra descriptor is benign;
        // multiple candidates with the same score mean the detected name is ambiguous.
        return best.size() == 1 ? best.get(0).id() : null;
    }
}
