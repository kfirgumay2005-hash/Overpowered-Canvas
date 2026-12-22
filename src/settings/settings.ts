/**
 * Plugin settings (data.json). Pure functions only — unit-tested.
 * Unknown module entries are kept, so downgrading the plugin never loses a module's settings.
 */
import type { LanguageSetting } from "../i18n";
import { isPlainObject } from "../data/validate";
import { migrateLegacyShortcuts, sanitizeOverrides, type ShortcutOverrides } from "../core/shortcuts/store";

export const SETTINGS_VERSION = 1;

/** Where the plugin keeps its files in the vault (note data, practice boards of the tutorials). */
export const DEFAULT_FILES_FOLDER = "Overpowered Canvas data";

/**
 * A vault folder path as typed by the user, cleaned up ("/a//b/ " → "a/b"), or null when it can't
 * hold the plugin's files: empty (the vault root), hidden (".obsidian"…), "." / "..", or with
 * characters file names can't have.
 */
export function cleanFolderPath(raw: string): string | null {
	const parts = raw.replace(/\\/g, "/").split("/").map((p) => p.trim()).filter(Boolean);
	if (parts.length === 0) return null;
	if (parts.some((p) => p.startsWith(".") || /[:*?"<>|#^[\]]/.test(p))) return null;
	return parts.join("/");
}

export const NEWS_MODES = ["dot", "notice", "off"] as const;
/** "dot": a dot on the tutorials button and marks in the list; "notice": a message as well. */
export type NewsMode = (typeof NEWS_MODES)[number];

export interface ModuleState {
	enabled: boolean;
	settings: Record<string, unknown>;
}

export interface PluginSettings {
	settingsVersion: number;
	language: LanguageSetting;
	modules: Record<string, ModuleState>;
	coexistence: {
		/** Overlapping plugin ids whose notice the user has already answered. */
		acknowledged: string[];
	};
	tutorials: {
		/** Ids of the tutorials finished at least once. */
		done: string[];
		/** Ids of all the tutorials this vault has had; a tutorial not listed came with an update. */
		known: string[];
		/** Tutorials that came with an update and weren't opened yet. */
		fresh: string[];
		/** The list wasn't opened since the last ones came. */
		unread: boolean;
	};
	/** How new tutorials are pointed out after an update. */
	news: NewsMode;
	/** Folder for the plugin's files (see DEFAULT_FILES_FOLDER). */
	filesFolder: string;
	/** Debug mode: on-screen messages about presses on page-navigation controls (core/debug.ts). */
	debug: boolean;
	/** Canvas shortcuts changed in the Shortcuts window: id → keys ([] = off). Absent = default. */
	shortcuts: ShortcutOverrides;
}

export function defaultSettings(): PluginSettings {
	return { settingsVersion: SETTINGS_VERSION, language: "auto", modules: {}, coexistence: { acknowledged: [] }, tutorials: { done: [], known: [], fresh: [], unread: false }, news: "dot", filesFolder: DEFAULT_FILES_FOLDER, debug: false, shortcuts: {} };
}

const LANGUAGES: readonly LanguageSetting[] = ["auto", "en", "zh", "ja", "hi", "ru"];

const ids = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.filter((x): x is string => typeof x === "string"))] : []);

export function sanitizeSettings(raw: unknown): PluginSettings {
	const out = defaultSettings();
	if (!isPlainObject(raw)) return out;

	if (typeof raw.language === "string" && (LANGUAGES as readonly string[]).includes(raw.language))
		out.language = raw.language as LanguageSetting;

	if (isPlainObject(raw.modules)) {
		for (const [id, entry] of Object.entries(raw.modules)) {
			if (!isPlainObject(entry)) continue;
			out.modules[id] = {
				enabled: typeof entry.enabled === "boolean" ? entry.enabled : false,
				settings: isPlainObject(entry.settings) ? { ...entry.settings } : {},
			};
		}
	}

	if (isPlainObject(raw.coexistence) && Array.isArray(raw.coexistence.acknowledged))
		out.coexistence.acknowledged = raw.coexistence.acknowledged.filter((x): x is string => typeof x === "string");

	if (isPlainObject(raw.tutorials)) {
		const { done, known, fresh, unread } = raw.tutorials;
		out.tutorials = { done: ids(done), known: ids(known), fresh: ids(fresh), unread: unread === true };
	}
	if ((NEWS_MODES as readonly unknown[]).includes(raw.news)) out.news = raw.news as NewsMode;

	// Before it was global, the folder was a setting of Canvas ⇄ Markdown.
	const legacy = out.modules["canvas-markdown"]?.settings.dataFolder;
	const folder = typeof raw.filesFolder === "string" ? raw.filesFolder : typeof legacy === "string" ? legacy : "";
	out.filesFolder = cleanFolderPath(folder) ?? DEFAULT_FILES_FOLDER;

	out.debug = raw.debug === true;

	// Before the Shortcuts window, two module options chose keys: their choice becomes an override.
	out.shortcuts = isPlainObject(raw.shortcuts) ? sanitizeOverrides(raw.shortcuts) : migrateLegacyShortcuts(out.modules);

	return out;
}

/**
 * Default sanitizer for a module's settings: every key of `defaults` takes the stored value
 * when it has the same JSON type, otherwise the default. Keys not in `defaults` are dropped.
 */
export function mergeWithDefaults<S extends object>(stored: unknown, defaults: S): S {
	const out = { ...defaults } as Record<string, unknown>;
	if (!isPlainObject(stored)) return out as S;
	for (const [key, def] of Object.entries(defaults)) {
		const value = stored[key];
		if (value === undefined || jsonType(value) !== jsonType(def)) continue;
		out[key] = isPlainObject(def) ? mergeWithDefaults(value, def) : Array.isArray(value) ? [...(value as unknown[])] : value;
	}
	return out as S;
}

function jsonType(value: unknown): string {
	if (value === null) return "null";
	if (Array.isArray(value)) return "array";
	if (typeof value === "number" && !Number.isFinite(value)) return "invalid";
	return typeof value;
}
