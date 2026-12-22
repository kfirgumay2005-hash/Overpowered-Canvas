/**
 * Languages that are not part of main.js: one file each in the repository, taken from the tag of the
 * installed version so its texts fit. Only the language in use is downloaded (Obsidian's own, or the
 * one chosen in the settings); a plugin update brings its new texts too. Kept in the plugin's folder, not under
 * `languages/`: where the plugin folder is a clone of the repository, those are the source files.
 */
import { requestUrl, type App } from "obsidian";
import { addObsidianTexts, obsidianPart, type ObsidianTexts } from "./obsidian-texts";
import { addLocale, cleanTable, type DownloadLocale, type LocaleTable } from "./index";

const FOLDER = "downloaded-languages";
const REPOSITORY = "https://raw.githubusercontent.com/kfirgumay2005-hash/Overpowered-Canvas";

export class LanguageFiles {
	/** The plugin version each language in use was downloaded for. */
	private readonly versions = new Map<DownloadLocale, string>();

	constructor(
		private readonly app: App,
		private readonly pluginDir: string,
		private readonly version: string,
	) {}

	private path(locale: DownloadLocale): string {
		return `${this.pluginDir}/${FOLDER}/${locale}.json`;
	}

	/** Reads a language downloaded earlier. False: there is none on this device. */
	async load(locale: DownloadLocale): Promise<boolean> {
		if (this.versions.has(locale)) return true;
		try {
			const { adapter } = this.app.vault;
			if (!(await adapter.exists(this.path(locale)))) return false;
			const file = JSON.parse(await adapter.read(this.path(locale))) as { version?: unknown; texts?: unknown } | null;
			const table = cleanTable(file?.texts);
			if (!table) return false;
			this.use(locale, table, obsidianPart(file?.texts), typeof file?.version === "string" ? file.version : "");
			return true;
		} catch {
			// Half written, or not readable: it can be downloaded again.
			return false;
		}
	}

	isCurrent(locale: DownloadLocale): boolean {
		return this.versions.get(locale) === this.version;
	}

	/** Throws when there is no connection or no such file. */
	async download(locale: DownloadLocale): Promise<void> {
		const raw = await this.fetch(locale);
		const table = cleanTable(raw);
		if (!table) throw new Error(`Not a language file: ${locale}`);
		const { adapter } = this.app.vault;
		const folder = `${this.pluginDir}/${FOLDER}`;
		if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
		await adapter.write(this.path(locale), JSON.stringify({ version: this.version, texts: raw }));
		this.use(locale, table, obsidianPart(raw), this.version);
	}

	private async fetch(locale: DownloadLocale): Promise<unknown> {
		const from = (ref: string) => requestUrl({ url: `${REPOSITORY}/${ref}/languages/${locale}.json` });
		try {
			return (await from(this.version)).json;
		} catch {
			// A version without a tag (a build of one's own).
			return (await from("main")).json;
		}
	}

	private use(locale: DownloadLocale, table: LocaleTable, obsidian: ObsidianTexts, version: string): void {
		addLocale(locale, table);
		addObsidianTexts(locale, obsidian);
		this.versions.set(locale, version);
	}
}
