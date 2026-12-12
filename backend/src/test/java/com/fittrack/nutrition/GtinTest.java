package com.fittrack.nutrition;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class GtinTest {

    @Test
    @DisplayName("known-valid UPC-A and EAN-13 codes verify")
    void validCodesVerify() {
        assertThat(Gtin.isValid("012345678905")).as("canonical UPC-A example").isTrue();
        assertThat(Gtin.isValid("3017620422003")).as("Nutella EAN-13").isTrue();
        assertThat(Gtin.isValid("5901234123457")).as("textbook EAN-13 example").isTrue();
        assertThat(Gtin.isValid("4006381333931")).as("textbook EAN-13 example").isTrue();
    }

    @Test
    @DisplayName("wrong check digits and wrong lengths are rejected")
    void invalidCodesRejected() {
        assertThat(Gtin.isValid("999999999999")).isFalse();
        assertThat(Gtin.isValid("3017620422004")).as("off-by-one check digit").isFalse();
        assertThat(Gtin.isValid("123")).isFalse();
        assertThat(Gtin.isValid("5901234123458")).as("valid example with last digit changed").isFalse();
        assertThat(Gtin.isValid(null)).isFalse();
        assertThat(Gtin.isValid("")).isFalse();
    }

    @Test
    @DisplayName("normalization strips spaces and dashes, rejects anything else")
    void normalization() {
        assertThat(Gtin.normalize(" 3017 620422 003 ")).isEqualTo("3017620422003");
        assertThat(Gtin.normalize("3-017620-422003")).isEqualTo("3017620422003");
        assertThat(Gtin.normalize("301762042200X")).isNull();
        assertThat(Gtin.normalize("")).isNull();
        assertThat(Gtin.normalize(null)).isNull();
    }

    @Test
    @DisplayName("width aliases pair UPC-A with its leading-zero EAN-13 form")
    void aliases() {
        assertThat(Gtin.aliases("012345678905")).containsExactly("012345678905", "0012345678905");
        assertThat(Gtin.aliases("0012345678905")).containsExactly("0012345678905", "012345678905");
        assertThat(Gtin.aliases("3017620422003")).containsExactly("3017620422003");
    }
}
