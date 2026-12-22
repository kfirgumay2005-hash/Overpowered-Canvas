import { inflateSync, strFromU8, strToU8 } from "fflate";
import packs from "locale-packs";
import { en, type I18nKey } from "./locales/en";

export type { I18nKey };
/** In the plugin itself. All but the English ones are packed (scripts/locale-packs.mjs). */
export const BUILT_IN = ["en", "en-GB", "zh", "ja", "hi", "ru"] as const;
/** Files in `languages/` of the repository, downloaded when one is used, with their own names. */
export const DOWNLOADS = {
	es: "Español",
	"es-MX": "Español (México)",
	pt: "Português (Portugal)",
	"pt-BR": "Português (Brasil)",
	fr: "Français",
	"fr-CA": "Français (Canada)",
	de: "Deutsch",
	it: "Italiano",
	nl: "Nederlands",
	ca: "Català",
	eu: "Euskara",
	gl: "Galego",
	el: "Ελληνικά",
	da: "Dansk",
	sv: "Svenska",
	no: "Norsk (bokmål)",
	fi: "Suomi",
	et: "Eesti",
	lv: "Latviešu",
	lt: "Lietuvių",
	uk: "Українська",
	pl: "Polski",
	cs: "Čeština",
	sk: "Slovenčina",
	hu: "Magyar",
	ro: "Română",
	bg: "Български",
	hr: "Hrvatski",
	sl: "Slovenščina",
	"sr-Latn": "Srpski (latinica)",
	tr: "Türkçe",
	he: "עברית",
	ar: "العربية",
	ko: "한국어",
	"zh-TW": "繁體中文",
	th: "ไทย",
	vi: "Tiếng Việt",
	id: "Bahasa Indonesia",
} as const;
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

const BRITISH: readonly (readonly [RegExp, string])[] = [
	[/(^|[^-\w])((?:re)?col)or(?=s?\b|ed\b|ing\b|ful)/gi, "$1$2our"],
	[/\b(cent)er(?=s?\b)/gi, "$1re"],
	[/\b(cent)er(?=ed\b|ing\b)/gi, "$1r"],
	[/\b(favo|neighbo)r/gi, "$1ur"],
	[/\b(label)(?=ed\b|ing\b)/gi, "$1l"],
	[/\b(customi|recogni|minimi|maximi|organi)z(?=e|ing)/gi, "$1s"],
];

/** American into British spelling; placeholders, code and links stay. */
export const toBritish = (text: string): string =>
	text
		.split(/(`[^`]*`|\{\w+\}|https?:\/\/[^\s)]+)/)
		.map((part, i) => (i % 2 ? part : BRITISH.reduce((all, [from, to]) => all.replace(from, to), part)))
		.join("");

/** The texts of a language; packed ones are unpacked the first time. Empty: not downloaded. */
export function localeTable(locale: Locale): LocaleTable {
	const ready = tables.get(locale);
	if (ready) return ready;
	if (isDownload(locale) || locale === "en") return {};
	if (locale === "en-GB") {
		const british = Object.fromEntries(Object.entries(en).map(([key, text]) => [key, toBritish(text)])) as LocaleTable;
		tables.set(locale, british);
		return british;
	}
	const values = JSON.parse(strFromU8(inflateSync(strToU8(atob(packs[locale]), true)))) as string[];
	const table = Object.fromEntries((Object.keys(en) as I18nKey[]).map((key, i) => [key, values[i]])) as LocaleTable;
	tables.set(locale, table);
	return table;
}

/** Obsidian's and the system's names for languages that have another one here. */
const ALIASES: Readonly<Record<string, Locale>> = { nb: "no", nn: "no", sr: "sr-Latn", "zh-hk": "zh-TW", "zh-mo": "zh-TW", "zh-hant": "zh-TW" };

/** Picks the UI locale: an explicit setting wins, otherwise follow Obsidian's language. */
export function resolveLocale(setting: LanguageSetting, obsidianLanguage: string): Locale {
	if (setting !== "auto") return setting;
	const wanted = obsidianLanguage.toLowerCase().replaceAll("_", "-");
	const find = (id: string) => LOCALE_IDS.find((l) => l.toLowerCase() === id) ?? (Object.prototype.hasOwnProperty.call(ALIASES, id) ? ALIASES[id] : undefined);
	return find(wanted) ?? find(wanted.split("-")[0]!) ?? "en";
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
