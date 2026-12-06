package com.fittrack.nutrition;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Conservative catalog matching: a confident wrong match is worse than no match. */
class FoodNameMatcherTest {
    private static final UUID BANANA = UUID.randomUUID();
    private static final UUID EGG_WHITE = UUID.randomUUID();
    private static final UUID BERRY = UUID.randomUUID();
    private static final UUID RICE_RAW = UUID.randomUUID();
    private static final UUID RICE_COOKED = UUID.randomUUID();

    private static final List<FoodNameMatcher.Candidate> CATALOG = List.of(
            new FoodNameMatcher.Candidate(BANANA, "Bananas, raw"),
            new FoodNameMatcher.Candidate(EGG_WHITE, "Egg, white, raw, fresh"),
            new FoodNameMatcher.Candidate(BERRY, "Blueberries, raw"),
            new FoodNameMatcher.Candidate(RICE_RAW, "Rice, white, long-grain, raw, enriched"),
            new FoodNameMatcher.Candidate(RICE_COOKED, "Rice, white, long-grain, cooked, unenriched"));

    @Test
    void commonVisionPhrasesResolve() {
        assertEquals(BANANA, FoodNameMatcher.match("banana slices", CATALOG));
        assertEquals(BERRY, FoodNameMatcher.match("blueberries", CATALOG));
        assertEquals(EGG_WHITE, FoodNameMatcher.match("egg white", CATALOG));
    }

    @Test
    void exactCatalogNamesResolve() {
        assertEquals(BANANA, FoodNameMatcher.match("Bananas, raw", CATALOG));
    }

    @Test
    void significantQualifiersAreNeverGuessed() {
        // "rice" alone would match raw (365 kcal/100g) or cooked (130 kcal/100g): refuse both.
        assertNull(FoodNameMatcher.match("rice", CATALOG));
        assertNull(FoodNameMatcher.match("brown rice", CATALOG));
        // Both rice rows carry the same tokens the query has; there is no single confident answer.
        assertNull(FoodNameMatcher.match("white rice", CATALOG));
    }

    @Test
    void ambiguousNamesStayUnmatched() {
        List<FoodNameMatcher.Candidate> duplicates = List.of(
                new FoodNameMatcher.Candidate(UUID.randomUUID(), "Egg, whole, cooked, fried"),
                new FoodNameMatcher.Candidate(UUID.randomUUID(), "Egg, whole, cooked, omelet"));
        assertNull(FoodNameMatcher.match("egg", duplicates));
        assertNull(FoodNameMatcher.match("something unknown", CATALOG));
        assertNull(FoodNameMatcher.match(null, CATALOG));
    }

    @Test
    void canonicalisationKeepsQualifiersButDropsPortions() {
        assertEquals("banana", FoodNameMatcher.canonical(FoodNameMatcher.normalize("Banana slices")));
        assertEquals("egg white", FoodNameMatcher.canonical(FoodNameMatcher.normalize("egg whites")));
        assertEquals("whole wheat bread",
                FoodNameMatcher.canonical(FoodNameMatcher.normalize("whole wheat bread pieces")));
    }
}
