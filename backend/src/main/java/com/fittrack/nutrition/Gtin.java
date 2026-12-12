package com.fittrack.nutrition;

import java.util.ArrayList;
import java.util.List;

/**
 * GTIN handling for barcode lookups: EAN-8, UPC-A (GTIN-12), EAN-13 and GTIN-14.
 *
 * <p>Used as a gate before any external fetch: a code whose check digit does not verify
 * cannot be a real scanned product code, so it is answered from the catalog only and never
 * sent to Open Food Facts or written into the catalog. That keeps junk codes (and the
 * 404 contract for them) cheap and deterministic, test suites included.
 */
public final class Gtin {

    private Gtin() {}

    /** Digits only, or null when anything else remains (letters, separators beyond spaces/dashes). */
    public static String normalize(String raw) {
        if (raw == null) return null;
        String digits = raw.trim().replace(" ", "").replace("-", "");
        if (digits.isEmpty() || !digits.chars().allMatch(Character::isDigit)) return null;
        return digits;
    }

    /** True when the length is a GTIN length and the final check digit verifies. */
    public static boolean isValid(String digits) {
        if (digits == null) return false;
        int len = digits.length();
        if (len != 8 && len != 12 && len != 13 && len != 14) return false;
        int sum = 0;
        // From the digit just left of the check digit, weights alternate 3, 1, 3, 1...
        boolean weightThree = true;
        for (int i = len - 2; i >= 0; i--) {
            int d = digits.charAt(i) - '0';
            sum += weightThree ? d * 3 : d;
            weightThree = !weightThree;
        }
        int check = (10 - (sum % 10)) % 10;
        return check == digits.charAt(len - 1) - '0';
    }

    /**
     * The same product coded at adjacent GTIN widths: UPC-A (12) is EAN-13 with a leading
     * zero, and GTIN-14 likewise drops one leading zero to EAN-13. Scanners and keyboards
     * disagree about which form gets typed, so catalog lookups try both.
     */
    public static List<String> aliases(String digits) {
        List<String> out = new ArrayList<>();
        out.add(digits);
        if (digits.length() == 12) {
            out.add("0" + digits);
        } else if (digits.length() == 13 && digits.startsWith("0")) {
            out.add(digits.substring(1));
        } else if (digits.length() == 14 && digits.startsWith("0")) {
            out.add(digits.substring(1));
        }
        return out;
    }
}
