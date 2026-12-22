import { afterEach, describe, expect, it, vi } from "vitest";
import { ObsidianTextSwitch, obsidianPart, readPack, toLatin } from "./obsidian-texts";

const files: Record<string, string> = {
	"/i18n/mapping.txt": "plugins.canvas.action-remove\nplugins.canvas.label-style\ncommands.zoom-in",
	"/i18n/de.txt": "Entfernen\n\nVergrößern",
};

function obsidian(language: string | null) {
	const data: Record<string, { default: { plugins: { canvas: Record<string, string> } } }> = {
		en: { default: { plugins: { canvas: { "action-remove": "Remove", "label-style": "Style" } } } },
		fr: { default: { plugins: { canvas: { "action-remove": "Supprimer" } } } },
	};
	const i18next = { language, t: (key: string) => key, getDataByLanguage: (id: string) => data[id] };
	vi.stubGlobal("window", { i18next, fetch: (path: string) => Promise.resolve({ ok: path in files, status: 404, text: () => Promise.resolve(files[path]) }) });
	return () => data[language ?? "en"]!.default.plugins.canvas;
}

afterEach(() => vi.unstubAllGlobals());

describe("Obsidian's own canvas texts", () => {
	it("reads a language file line by line, without the empty ones", () => {
		expect(readPack("a.b\nc\nd\r", "x\\ny\n\nz\r")).toEqual({ "a.b": "x\ny", d: "z" });
	});

	it("takes them from our files by their prefix", () => {
		expect(obsidianPart({ "obsidian:plugins.canvas.x": "y", "common.cancel": "z" })).toEqual({ "plugins.canvas.x": "y" });
		expect(obsidianPart(null)).toEqual({});
	});

	it("writes Serbian in Latin letters", () => {
		expect(toLatin("Повучите да додате картицу {{count}} Љубав")).toBe("Povučite da dodate karticu {{count}} Ljubav");
	});

	it("replaces the canvas texts and puts them back", async () => {
		const canvas = obsidian(null);
		const texts = new ObsidianTextSwitch(() => []);
		await texts.use("de");
		expect(canvas()).toEqual({ "action-remove": "Entfernen", "label-style": "Style" });
		await texts.use("hi");
		expect(canvas()["action-remove"]).toBe("हटाएँ");
		await texts.use(null);
		expect(canvas()).toEqual({ "action-remove": "Remove", "label-style": "Style" });
	});

	it("has English for an Obsidian in another language", async () => {
		const canvas = obsidian("fr");
		const texts = new ObsidianTextSwitch(() => []);
		await texts.use("en");
		expect(canvas()["action-remove"]).toBe("Remove");
		texts.stop();
		expect(canvas()).toEqual({ "action-remove": "Supprimer" });
	});

	it("translates Edit in the menus of a card only", async () => {
		obsidian(null);
		const texts = new ObsidianTextSwitch(() => []);
		const button = { label: "interface.menu.edit", getAttribute: () => button.label, setAttribute: (_: string, text: string) => (button.label = text) };
		const menuEl = { querySelectorAll: () => [{ parentElement: button }] } as unknown as HTMLElement;
		texts.cardMenu(menuEl);
		expect(button.label).toBe("interface.menu.edit");
		await texts.use("hi");
		texts.cardMenu(menuEl);
		expect(button.label).toBe("संपादित करें");
	});

	it("leaves everything alone for a language nobody has", async () => {
		const canvas = obsidian(null);
		await new ObsidianTextSwitch(() => []).use("et");
		expect(canvas()["action-remove"]).toBe("Remove");
	});
});
