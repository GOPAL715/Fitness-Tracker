// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { SPEECH_LANG, startVoiceSearch, voiceSupported } from "../src/lib/voice";
import { SUPPORTED_LOCALES } from "../src/lib/locales";

describe("voice search", () => {
  it("maps every supported locale to a BCP-47 speech language", () => {
    for (const locale of SUPPORTED_LOCALES) {
      expect(SPEECH_LANG[locale]).toMatch(/^[a-z]{2}-[A-Z]{2}$/);
    }
    expect(SPEECH_LANG.hi).toBe("hi-IN");
    expect(SPEECH_LANG.zh).toBe("zh-CN");
  });

  it("reports unsupported (no fake listening state) where the API is absent", () => {
    expect(voiceSupported()).toBe(false);
    let ended = false;
    const session = startVoiceSearch("en", () => undefined, () => { ended = true; });
    expect(session).toBeNull();
  });
});
