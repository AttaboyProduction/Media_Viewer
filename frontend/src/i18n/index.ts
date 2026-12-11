export type Locale = 'en' | 'ru'

import { RU_TRANSLATIONS } from './ru'

/** All available localization files; a new language ships as one file in this folder. */
export const LOCALES: readonly { code: Locale; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'ru', name: 'Русский' },
]

export const DEFAULT_LOCALE: Locale = 'en'

/**
 * Keys are the exact English UI text. Each localization file maps the English
 * text to its translated line; English itself resolves to the key, so en needs
 * no translations file. Missing keys in a file fall back to English.
 */
const TRANSLATIONS: Partial<Record<Locale, Record<string, string>>> = {
  ru: RU_TRANSLATIONS,
}

let activeLocale: Locale = DEFAULT_LOCALE

export function getLocale(): Locale {
  return activeLocale
}

/** Resolve the UI language at launch and after a Settings change. */
export function setLocale(locale: string | undefined | null): void {
  activeLocale = (LOCALES.some((l) => l.code === locale) ? locale : DEFAULT_LOCALE) as Locale
}

/** Translate: English text in, localized line out (English returns the input). */
export function t(text: string): string {
  if (activeLocale === DEFAULT_LOCALE) return text
  return TRANSLATIONS[activeLocale]?.[text] ?? text
}

/** Parameterized translate: placeholders like {count} are filled from params. */
export function tf(template: string, params: Record<string, string | number>): string {
  let out = t(template)
  for (const [name, value] of Object.entries(params)) {
    out = out.split(`{${name}}`).join(String(value))
  }
  return out
}

/**
 * Localize a tag group label. Default groups come from the backend seed with
 * English labels, so display goes through t() keyed by that English label;
 * custom group labels are stored as entered and pass through unchanged
 * unless a translation exists.
 */
export function translateGroupLabel(label: string): string {
  return t(label)
}
