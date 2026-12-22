import { describe, expect, it } from "vitest";
import { createTranslator, LOCALE_IDS } from "../i18n";
import { findLanguages, languageChoices } from "./language-picker";

const choices = languageChoices(createTranslator("en"), "en");
const find = (query: string) => findLanguages(choices, query).map((c) => c.id);

describe("language picker", () => {
	it("lists every language once by name, following Obsidian first", () => {
		expect(find("")[0]).toBe("auto");
		expect(find("").sort()).toEqual(["auto", ...LOCALE_IDS].sort());
		expect(find("").indexOf("ar")).toBeLessThan(find("").indexOf("it"));
	});

	it("finds a language by its own name, its English name and without accents", () => {
		expect(find("עבר")).toEqual(["he"]);
		expect(find("hebrew")).toEqual(["he"]);
		expect(find("francais").sort()).toEqual(["fr", "fr-CA"]);
		expect(find("portuguese").sort()).toEqual(["pt", "pt-BR"]);
		expect(find("日本")).toEqual(["ja"]);
		expect(find("obsidian")).toEqual(["auto"]);
		expect(find("klingon")).toEqual([]);
	});

	it("finds it by its name in the language in use, and still in English", () => {
		const german = languageChoices(createTranslator("de"), "de");
		expect(findLanguages(german, "spanisch").map((c) => c.id).sort()).toEqual(["es", "es-MX"]);
		expect(findLanguages(german, "spanish").map((c) => c.id).sort()).toEqual(["es", "es-MX"]);
	});

	it("shows a name only once in its own language", () => {
		expect(languageChoices(createTranslator("de"), "de").find((c) => c.id === "de")?.label).toBe("Deutsch");
	});
});
