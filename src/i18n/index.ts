import { inflateSync, strFromU8, strToU8 } from "fflate";
import packs from "locale-packs";
import { en, type I18nKey } from "./locales/en";

export type { I18nKey };
/** In the plugin itself. All but English are packed (scripts/locale-packs.mjs). */
export const BUILT_IN = ["en", "zh", "ja", "hi", "ru"] as const;
/** Files in `languages/` of the repository, downloaded when one is used, with their own names. */
export const DOWNLOADS = { es: "Español", pt: "Português (Brasil)", fr: "Français", de: "Deutsch", ko: "한국어", he: "עברית", ar: "العربية" } as const;
export type DownloadLocale = keyof typeof DOWNLOADS;
export type Locale = (typeof BUILT_IN)[number] | DownloadLocale;
export type LanguageSetting = "auto" | Locale;
export type I18nVars = Readonly<Record<string, string | number>>;
export type Translate = (key: I18nKey, vars?: I18nVars) => string;
/** A key that is missing is shown in English. */
export type LocaleTable = Readonly<Partial<Record<I18nKey, string>>>;

export const LOCALE_IDS: readonly Locale[] = [...BUILT_IN, ...(Object.keys(DOWNLOADS) as DownloadLocale[])];
export const isDownload = (locale: Locale): locale is DownloadLocale => Object.prototype.hasOwnProperty.call(DOWNLOADS, locale);
/** Written from right to left. */
export const isRtl = (locale: Locale): boolean => locale === "he" || locale === "ar";

const tables = new Map<Locale, LocaleTable>([["en", en]]);

/** A downloaded language can be used from now on. */
export function addLocale(locale: DownloadLocale, table: LocaleTable): void {
	tables.set(locale, table);
}

export const hasLocale = (locale: Locale): boolean => !isDownload(locale) || tables.has(locale);

/** The texts of a language; packed ones are unpacked the first time. Empty: not downloaded. */
export function localeTable(locale: Locale): LocaleTable {
	const ready = tables.get(locale);
	if (ready) return ready;
	if (isDownload(locale) || locale === "en") return {};
	const values = JSON.parse(strFromU8(inflateSync(strToU8(atob(packs[locale]), true)))) as string[];
	const table = Object.fromEntries((Object.keys(en) as I18nKey[]).map((key, i) => [key, values[i]])) as LocaleTable;
	tables.set(locale, table);
	return table;
}

/** Picks the UI locale: an explicit setting wins, otherwise follow Obsidian's language. */
export function resolveLocale(setting: LanguageSetting, obsidianLanguage: string): Locale {
	if (setting !== "auto") return setting;
	const base = obsidianLanguage.toLowerCase().split(/[-_]/)[0] ?? "";
	return (LOCALE_IDS as readonly string[]).includes(base) ? (base as Locale) : "en";
}

/** Replaces {name} placeholders. Unknown placeholders are left as-is so mistakes stay visible. */
export function interpolate(template: string, vars?: I18nVars): string {
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (match, name: string) =>
		Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match,
	);
}

export function createTranslator(locale: Locale): Translate {
	const table = localeTable(locale);
	return (key, vars) => interpolate(table[key] ?? en[key] ?? key, vars);
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();

/** What of a language file can be used: known keys whose text has the same placeholders. Null: it isn't one. */
export function cleanTable(raw: unknown): LocaleTable | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
	const out: Partial<Record<I18nKey, string>> = {};
	for (const key of Object.keys(en) as I18nKey[]) {
		const text = (raw as Record<string, unknown>)[key];
		if (typeof text === "string" && text !== "" && placeholders(text) === placeholders(en[key])) out[key] = text;
	}
	return Object.keys(out).length ? out : null;
}
