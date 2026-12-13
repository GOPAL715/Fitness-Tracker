/**
 * Browser speech-recognition helper for voice food logging.
 *
 * <p>Uses the Web Speech API where the browser offers it (Chrome/Edge desktop and
 * Android; Safari supports a prefixed variant). Recognition runs in the browser's
 * speech service — like barcode scanning, the feature simply reports unsupported
 * where the API is absent rather than pretending. The transcript only ever fills
 * the food-search box; the user still picks the catalog food and amount.
 */
import type { Locale } from "./locales";

export const SPEECH_LANG: Record<Locale, string> = {
  en: "en-US",
  hi: "hi-IN",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  pt: "pt-BR",
  ja: "ja-JP",
  ko: "ko-KR",
  zh: "zh-CN",
};

type RecognitionResultEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>> };

type RecognitionInstance = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type RecognitionCtor = new () => RecognitionInstance;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function voiceSupported(): boolean {
  return recognitionCtor() !== null;
}

export type VoiceSession = { stop: () => void };

/**
 * Starts a one-shot recognition. {@code onTranscript} receives the best interim/final
 * transcript; {@code onEnd} fires when recognition stops for any reason.
 */
export function startVoiceSearch(
  locale: Locale,
  onTranscript: (text: string) => void,
  onEnd: () => void,
): VoiceSession | null {
  const Ctor = recognitionCtor();
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = SPEECH_LANG[locale] ?? "en-US";
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  rec.onresult = (event) => {
    const first = event.results?.[0]?.[0];
    if (first?.transcript) onTranscript(first.transcript);
  };
  rec.onerror = () => onEnd();
  rec.onend = () => onEnd();
  try {
    rec.start();
  } catch {
    onEnd();
    return null;
  }
  return { stop: () => { try { rec.stop(); } catch { /* already stopped */ } } };
}
