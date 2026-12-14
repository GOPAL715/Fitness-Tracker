/**
 * Full translation registry: importing this module registers every locale dictionary
 * (see `./en`). The app entry only loads it lazily for non-English locales; tests and
 * server-shaped fixtures import it directly.
 */
import type { Dictionary, Locale } from "./locales/en";
import { en, registerDictionaries } from "./locales/en";
import { hi } from "./locales/hi";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { de } from "./locales/de";
import { pt } from "./locales/pt";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { zh } from "./locales/zh";

export const TRANSLATIONS: Record<Locale, Dictionary> = { en, hi, es, fr, de, pt, ja, ko, zh };

registerDictionaries(TRANSLATIONS);

export { en, translate, registerDictionaries, dictionaryRegistry, SUPPORTED_LOCALES, LOCALE_NAMES, LOCALE_STORAGE_KEY, isLocale, detectLocale } from "./locales/en";
export type { Locale, TranslationKey, Dictionary } from "./locales/en";

