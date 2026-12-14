import { createContext, useContext, useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import {
  detectLocale, translate, registerDictionaries, LOCALE_STORAGE_KEY,
  type Dictionary, type Locale, type TranslationKey,
} from "./locales/en";

export type LocaleContextValue = {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
};

/**
 * Default value is English so components rendered without a provider (unit tests,
 * isolated previews) keep working exactly as before localization.
 */
const LocaleContext = createContext<LocaleContextValue>({
  locale: "en",
  setLocale: () => undefined,
  t: (key, vars) => translate("en", key, vars),
});

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

/**
 * The eight non-English dictionaries are loaded lazily, one locale chunk at a time:
 * the entry bundle carries English only (~93 kB of source), and switching language
 * fetches just that language's chunk (~100 kB source). While a chunk is in flight
 * `translate` falls back to English, then the provider re-renders with the registered
 * dictionary. Tests that force a locale import `./locales` themselves, which registers
 * everything synchronously.
 */
const dictionariesLoaded = new Set<Locale>(["en"]);

const DICTIONARY_LOADERS: Partial<Record<Locale, () => Promise<Partial<Record<Locale, Dictionary>>>>> = {
  hi: () => import("./locales/hi") as Promise<Partial<Record<Locale, Dictionary>>>,
  es: () => import("./locales/es") as Promise<Partial<Record<Locale, Dictionary>>>,
  fr: () => import("./locales/fr") as Promise<Partial<Record<Locale, Dictionary>>>,
  de: () => import("./locales/de") as Promise<Partial<Record<Locale, Dictionary>>>,
  pt: () => import("./locales/pt") as Promise<Partial<Record<Locale, Dictionary>>>,
  ja: () => import("./locales/ja") as Promise<Partial<Record<Locale, Dictionary>>>,
  ko: () => import("./locales/ko") as Promise<Partial<Record<Locale, Dictionary>>>,
  zh: () => import("./locales/zh") as Promise<Partial<Record<Locale, Dictionary>>>,
};

function ensureDictionaries(locale: Locale): Promise<void> {
  if (dictionariesLoaded.has(locale)) return Promise.resolve();
  const loader = DICTIONARY_LOADERS[locale];
  if (!loader) return Promise.resolve();
  return loader().then((dicts) => {
    registerDictionaries(dicts);
    dictionariesLoaded.add(locale);
  });
}

export function LocaleProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  /** Tests/hooks may force a locale; production reads storage/browser detection. */
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectLocale());
  const [, bump] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    if (dictionariesLoaded.has(locale)) return;
    let live = true;
    void ensureDictionaries(locale).then(() => {
      if (live) bump();
    }).catch(() => {
      // Chunk failed to load (offline mid-switch): English fallback stays; a later
      // locale change retries because `dictionariesLoaded` was not updated.
    });
    return () => { live = false; };
  }, [locale]);

  const value = useMemo<LocaleContextValue>(() => ({
    locale,
    setLocale: (next) => {
      setLocaleState(next);
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // Private mode: the choice still applies for this session.
      }
    },
    t: (key, vars) => translate(locale, key, vars),
  }), [locale]);

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}
