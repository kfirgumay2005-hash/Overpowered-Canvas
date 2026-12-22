import { describe, expect, it } from "vitest";
import { addLocale, cleanTable, createTranslator, hasLocale, interpolate, isDownload, LOCALE_IDS, localeTable, resolveLocale, toBritish, type LocaleTable } from "./index";
import { en, type I18nKey } from "./locales/en";
import { ja } from "./locales/ja";
import { hi as obsidianHi } from "./locales/obsidian-hi";
import { obsidianPart } from "./obsidian-texts";
import { languages } from "../testing/languages";

describe("resolveLocale", () => {
	it("uses the explicit setting", () => {
		expect(resolveLocale("ja", "en")).toBe("ja");
		expect(resolveLocale("en", "zh")).toBe("en");
	});
	it("follows Obsidian's language in auto mode", () => {
		expect(resolveLocale("auto", "zh")).toBe("zh");
		expect(resolveLocale("auto", "zh-TW")).toBe("zh-TW");
		expect(resolveLocale("auto", "zh-CN")).toBe("zh");
		expect(resolveLocale("auto", "en-GB")).toBe("en-GB");
		expect(resolveLocale("auto", "es-MX")).toBe("es-MX");
		expect(resolveLocale("auto", "es-AR")).toBe("es");
		expect(resolveLocale("auto", "pt")).toBe("pt");
		expect(resolveLocale("auto", "nb")).toBe("no");
		expect(resolveLocale("auto", "sr")).toBe("sr-Latn");
		expect(resolveLocale("auto", "ru")).toBe("ru");
		expect(resolveLocale("auto", "pt-BR")).toBe("pt-BR");
		expect(resolveLocale("auto", "he")).toBe("he");
		expect(resolveLocale("auto", "fa")).toBe("en");
		expect(resolveLocale("auto", "")).toBe("en");
	});
});

describe("interpolate", () => {
	it("fills placeholders", () => {
		expect(interpolate("{a} and {b}", { a: 1, b: "two" })).toBe("1 and two");
	});
	it("keeps unknown placeholders visible", () => {
		expect(interpolate("{a} {missing}", { a: "x" })).toBe("x {missing}");
	});
	it("returns the template when no vars are given", () => {
		expect(interpolate("{a}")).toBe("{a}");
	});
});

describe("languages", () => {
	const keys = Object.keys(en) as I18nKey[];
	const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

	it("packed ones unpack to what their files say", () => {
		expect(localeTable("ja")).toEqual(ja);
	});

	for (const locale of LOCALE_IDS) {
		it(`${locale} has every text, with the same placeholders`, () => {
			const table: LocaleTable = (isDownload(locale) ? languages[locale] : localeTable(locale)) ?? {};
			expect(Object.keys(table).filter((key) => !key.startsWith("obsidian:")).sort()).toEqual([...keys].sort());
			for (const key of keys) {
				expect(table[key], key).toBeTruthy();
				expect(names(table[key]!), key).toEqual(names(en[key]));
			}
		});
	}

	// Obsidian has no translation for these: our files hold its canvas texts too.
	for (const locale of ["et", "eu", "hr", "lt", "sl"] as const) {
		it(`${locale} has Obsidian's own canvas texts, with the same placeholders`, () => {
			const own = obsidianPart(languages[locale] ?? {}) ?? {};
			const slots = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
			expect(Object.keys(own).sort()).toEqual(Object.keys(obsidianHi).sort());
			for (const [key, text] of Object.entries(obsidianHi)) expect(slots(own[key]!), key).toEqual(slots(text));
		});
	}

	it("spells British English without touching code and placeholders", () => {
		expect(toBritish("Center the colored card `opc-color` {color}, Customize colors. A centered label, labeled")).toBe("Centre the coloured card `opc-color` {color}, Customise colours. A centred label, labelled");
	});

	it("one that isn't downloaded is in English, and in use once it is there", () => {
		expect(hasLocale("fr")).toBe(false);
		expect(createTranslator("fr")("common.cancel")).toBe(en["common.cancel"]);
		addLocale("fr", { "common.cancel": "Annuler" });
		expect(hasLocale("fr")).toBe(true);
		const t = createTranslator("fr");
		expect([t("common.cancel"), t("common.apply")]).toEqual(["Annuler", en["common.apply"]]);
	});

	it("takes from a file only what fits", () => {
		expect(cleanTable({ "common.cancel": "Annuler", "common.apply": "", "diagnostics.patches.copied": "sans nombre", nope: "x" })).toEqual({ "common.cancel": "Annuler" });
		for (const bad of [null, [], "x", {}, { nope: "x" }]) expect(cleanTable(bad)).toBeNull();
	});

	it("translator interpolates", () => {
		const t = createTranslator("ja");
		expect(t("diagnostics.patches.copied", { count: 3 })).toContain("3");
	});
});
