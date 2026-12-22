/**
 * Obsidian's own texts on a canvas ("Drag to add card", the menus…) in the language of the plugin, when it
 * differs from Obsidian's. Obsidian brings its translations along (`/i18n/<id>.txt`, one text per line in the
 * order of `/i18n/mapping.txt`); the canvas part of one is put in place of what is in use, in memory only. For
 * languages Obsidian doesn't have, our language files hold these texts, under `obsidian:<key>`.
 * Whatever isn't as expected here is left alone: then Obsidian's texts stay as they were.
 */
import type { Menu, MenuItem } from "obsidian";
import type { CanvasLike } from "../internals/types";
import type { Locale } from "./index";
import { hi } from "./locales/obsidian-hi";

export type ObsidianTexts = Readonly<Record<string, string>>;

const PREFIX = "obsidian:";
const CANVAS = "plugins.canvas.";
/** Obsidian's file for a language of ours with another name. */
const PACKS: Partial<Record<Locale, string>> = { "es-MX": "es", "fr-CA": "fr", "sr-Latn": "sr" };

/** Buttons that are already there when the language changes, by icon. */
const BUTTONS: Readonly<Record<string, string>> = {
	"lucide-sticky-note": "plugins.canvas.action-drag-to-add-card",
	"lucide-file-text": "plugins.canvas.action-drag-to-add-note",
	"lucide-file-image": "plugins.canvas.action-drag-to-add-media",
	"lucide-settings": "plugins.canvas.label-canvas-settings",
	"lucide-plus": "commands.zoom-in",
	"lucide-rotate-cw": "commands.reset-zoom",
	"lucide-maximize": "plugins.canvas.action-zoom-to-fit",
	"lucide-minus": "commands.zoom-out",
	"lucide-undo-2": "setting.mobile-toolbar.option-undo",
	"lucide-redo-2": "setting.mobile-toolbar.option-redo",
};

/** "Edit" in the menus of a card. It isn't part of the canvas texts, and other menus of Obsidian use it too. */
const EDIT = "interface.menu.edit";
const EDIT_ICON = "lucide-edit";

interface Bundle {
	plugins?: { canvas?: Record<string, string> };
}

interface I18next {
	language?: string | null;
	t(key: string): string;
	getDataByLanguage(language: string): { default?: Bundle } | undefined;
}

const LATIN: Readonly<Record<string, string>> = Object.fromEntries(
	"а-a б-b в-v г-g д-d ђ-đ е-e ж-ž з-z и-i ј-j к-k л-l љ-lj м-m н-n њ-nj о-o п-p р-r с-s т-t ћ-ć у-u ф-f х-h ц-c ч-č џ-dž ш-š".split(" ").map((pair) => pair.split("-") as [string, string]),
);

/** Serbian Cyrillic in Latin letters. */
export function toLatin(text: string): string {
	return text.replace(/\p{Script=Cyrillic}/gu, (c) => {
		const latin = LATIN[c.toLowerCase()] ?? c;
		return c === c.toLowerCase() ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
	});
}

/** The texts of one of Obsidian's language files. */
export function readPack(mapping: string, pack: string): ObsidianTexts {
	const values = pack.split("\n");
	const out: Record<string, string> = {};
	mapping.split("\n").forEach((key, i) => {
		const text = values[i]?.trimEnd();
		if (text) out[key.trimEnd()] = text.replaceAll("\\n", "\n");
	});
	return out;
}

/** Obsidian's texts in a language file of ours. */
export function obsidianPart(raw: unknown): ObsidianTexts {
	const out: Record<string, string> = {};
	if (typeof raw === "object" && raw !== null) for (const [key, text] of Object.entries(raw)) if (key.startsWith(PREFIX) && typeof text === "string" && text) out[key.slice(PREFIX.length)] = text;
	return out;
}

const own = new Map<Locale, ObsidianTexts>([["hi", hi]]);

export function addObsidianTexts(locale: Locale, texts: ObsidianTexts): void {
	if (Object.keys(texts).length) own.set(locale, texts);
}

export class ObsidianTextSwitch {
	/** Puts Obsidian's own texts back. */
	private undo: (() => void) | null = null;
	private texts: ObsidianTexts | null = null;
	private turn = 0;

	constructor(private readonly canvases: () => readonly CanvasLike[]) {}

	private get i18n(): I18next | null {
		const found = (window as unknown as { i18next?: Partial<I18next> }).i18next;
		return typeof found?.t === "function" && typeof found.getDataByLanguage === "function" ? (found as I18next) : null;
	}

	/** Null: as Obsidian has them. */
	async use(locale: Locale | null): Promise<void> {
		const turn = ++this.turn;
		const texts = locale && (await this.textsOf(locale));
		if (turn !== this.turn) return;
		this.apply(texts);
	}

	stop(): void {
		this.turn++;
		this.apply(null);
	}

	private async textsOf(locale: Locale): Promise<ObsidianTexts | null> {
		const i18n = this.i18n;
		const pack = PACKS[locale] ?? locale;
		if (!i18n || (i18n.language || "en") === locale) return null;
		const ours = own.get(locale);
		if (ours) return ours;
		if (pack === "en" || pack === "en-GB") return this.english(i18n);
		try {
			const read = async (name: string) => {
				// A file of the app itself, which requestUrl can't reach.
				const response = await window.fetch(`/i18n/${name}.txt`);
				if (!response.ok) throw new Error(`${name}: ${response.status}`);
				return response.text();
			};
			const texts = readPack(...(await Promise.all([read("mapping"), read(pack)])));
			return locale === "sr-Latn" ? Object.fromEntries(Object.entries(texts).map(([key, text]) => [key, toLatin(text)])) : texts;
		} catch {
			return null;
		}
	}

	private english(i18n: I18next): ObsidianTexts | null {
		const canvas = i18n.getDataByLanguage("en")?.default?.plugins?.canvas;
		if (!canvas || !i18n.language || i18n.language === "en") return null;
		const others = { [EDIT]: "Edit", "commands.zoom-in": "Zoom in", "commands.zoom-out": "Zoom out", "commands.reset-zoom": "Reset zoom", "setting.mobile-toolbar.option-undo": "Undo", "setting.mobile-toolbar.option-redo": "Redo" };
		return { ...Object.fromEntries(Object.entries(canvas).map(([key, text]) => [CANVAS + key, text])), ...others };
	}

	private apply(texts: ObsidianTexts | null): void {
		this.undo?.();
		this.undo = null;
		const had = this.texts !== null;
		this.texts = null;
		const i18n = this.i18n;
		const plugins = i18n?.getDataByLanguage(i18n.language || "en")?.default?.plugins;
		if (texts && plugins?.canvas) {
			const before = plugins.canvas;
			const canvas = { ...before };
			for (const [key, text] of Object.entries(texts)) if (key.startsWith(CANVAS)) canvas[key.slice(CANVAS.length)] = text;
			plugins.canvas = canvas;
			this.texts = texts;
			this.undo = () => {
				// Another copy of the texts came in the meantime (Obsidian loaded its language): it stays.
				if (plugins.canvas === canvas) plugins.canvas = before;
			};
		}
		if (had || this.texts) for (const canvas of this.canvases()) this.label(canvas);
	}

	/** A canvas that was just opened: a few of its buttons take texts from outside the canvas part. */
	opened(canvas: CanvasLike): void {
		if (this.texts) this.label(canvas);
	}

	/** The menu over the selected card, just drawn. */
	cardMenu(menuEl: HTMLElement): void {
		const text = this.texts?.[EDIT];
		const before = text && this.i18n?.t(EDIT);
		if (before) for (const el of Array.from(menuEl.querySelectorAll(`[aria-label] > .${EDIT_ICON}`))) if (el.parentElement?.getAttribute("aria-label") === before) el.parentElement.setAttribute("aria-label", text);
	}

	/** The right-click menu of a card. Obsidian adds its own items after it told others about the menu. */
	contextMenu(menu: Menu): void {
		const text = this.texts?.[EDIT];
		const before = text && this.i18n?.t(EDIT);
		if (!before) return;
		window.queueMicrotask(() => {
			const { items } = menu as unknown as { items?: (Partial<MenuItem> & { titleEl?: HTMLElement; iconEl?: HTMLElement })[] };
			for (const item of items ?? []) if (item.titleEl?.textContent === before && item.iconEl?.querySelector(`.${EDIT_ICON}`)) item.setTitle?.(text);
		});
	}

	private label(canvas: CanvasLike): void {
		const i18n = this.i18n;
		if (!i18n) return;
		const buttons = canvas.wrapperEl.querySelectorAll<HTMLElement>(".canvas-card-menu > .canvas-card-menu-button, .canvas-controls > .canvas-control-group > .canvas-control-item");
		for (const el of Array.from(buttons)) {
			if (/\bopc-/.test(`${el.className} ${el.parentElement?.matches(".canvas-control-group") ? el.parentElement.className : ""}`)) continue;
			const icon = Array.from(el.querySelector("svg")?.classList ?? []).find((c) => Object.prototype.hasOwnProperty.call(BUTTONS, c));
			const before = el.getAttribute("aria-label");
			if (!icon || !before) continue;
			const key = BUTTONS[icon]!;
			// The key of "Zoom to fit" is part of its label.
			const suffix = key.endsWith("zoom-to-fit") ? (/\s*\([^()]*\)$/.exec(before)?.[0] ?? "") : "";
			const label = (this.texts?.[key] ?? i18n.t(key)) + suffix;
			if (label !== before) el.setAttribute("aria-label", label);
		}
	}
}
