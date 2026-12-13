import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  detectLocale, translate, LOCALE_STORAGE_KEY,
  type Locale, type TranslationKey,
} from "./locales";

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

export function LocaleProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  /** Tests/hooks may force a locale; production reads storage/browser detection. */
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? detectLocale());

  useEffect(() => {
    document.documentElement.lang = locale;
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
