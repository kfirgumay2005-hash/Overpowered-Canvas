/** The libraries of the vault: `.excalidrawlib` and `.kicad_sym` files, and the icons placed from them, in the plugin's folder. */
import { normalizePath, TFile, TFolder, type App } from "obsidian";
import { logError } from "../../core/log";
import { ensureFolder } from "../../settings/files-folder";
import { iconKey, parseLibrary, renameInLibrary, toPicture, type LibraryIcon, type Picture } from "./excalidraw";
import { addDocs, fromLegacy, type SymbolDocs } from "./kicad-legacy";
import { drawSymbol, packSymbols, parseSymbols, SYMBOLS_EXTENSION, type KicadSymbol } from "./kicad";

export const LIBRARY_EXTENSION = "excalidrawlib";
export { SYMBOLS_EXTENSION };

const parse = (extension: string, text: string) => (extension === SYMBOLS_EXTENSION ? parseSymbols(text) : parseLibrary(text));

export interface Library {
	file: TFile;
	name: string;
	icons: LibraryIcon[];
	/** Imported here; a library kept elsewhere in the vault (by Excalidraw, say) is shown but never removed. */
	own: boolean;
}

/** A file or folder name from a library's own words. */
export const safeName = (name: string) =>
	name
		.replace(/[\\/:*?"<>|#^[\]\p{Cc}]/gu, " ")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+|\.+$/g, "")
		.slice(0, 80)
		.trim();

/** "basic-ux-wireframing-elements" → "Basic ux wireframing elements". */
export const libraryTitle = (basename: string) => {
	const words = basename.replace(/[-_]+/g, " ").trim();
	return words.charAt(0).toUpperCase() + words.slice(1);
};

export class LibraryStore {
	private readonly parsed = new Map<string, { mtime: number; icons: LibraryIcon[]; drawings: string }>();
	private readonly pictures = new WeakMap<LibraryIcon, Picture>();
	private readonly keys = new WeakMap<LibraryIcon, string>();

	constructor(
		private readonly app: App,
		private readonly filesFolder: () => string,
	) {}

	private get folder(): string {
		return normalizePath(`${this.filesFolder()}/Libraries`);
	}

	async list(): Promise<Library[]> {
		const own = (f: TFile) => f.parent?.path === this.folder;
		const files = this.app.vault.getFiles().filter((f) => f.extension === LIBRARY_EXTENSION || f.extension === SYMBOLS_EXTENSION);
		files.sort((a, b) => Number(own(b)) - Number(own(a)) || a.basename.localeCompare(b.basename, undefined, { numeric: true }));
		const out: Library[] = [];
		const shown = new Set<string>();
		for (const file of files) {
			let known = this.parsed.get(file.path);
			if (known?.mtime !== file.stat.mtime) {
				const text = await this.app.vault.cachedRead(file);
				const icons = parse(file.extension, text) ?? [];
				known = { mtime: file.stat.mtime, icons, drawings: this.drawings(icons) };
				this.parsed.set(file.path, known);
			}
			// The same library kept in two places is shown once; Excalidraw's own one may still be empty.
			if (!own(file) && (!known.icons.length || shown.has(known.drawings))) continue;
			shown.add(known.drawings);
			out.push({ file, name: libraryTitle(file.basename), icons: known.icons, own: own(file) });
		}
		return out;
	}

	/** Is this file the picture of an icon placed from a library? */
	isIcon(path: string): boolean {
		return path.startsWith(`${this.folder}/`) && path.endsWith(".svg");
	}

	/** What a library draws, whatever its icons are called: two files with the same icons are one library. */
	private drawings(icons: readonly LibraryIcon[]): string {
		return icons.map((icon) => this.key(icon)).join();
	}

	/**
	 * Writes names into every library file that has these icons ("": no name). Returns the names they had
	 * there, and how many files could not be written.
	 */
	async writeNames(names: ReadonlyMap<string, string>): Promise<{ before: Map<string, string>; failed: number }> {
		const before = new Map<string, string>();
		let failed = 0;
		for (const file of this.app.vault.getFiles()) {
			if (file.extension !== LIBRARY_EXTENSION) continue;
			try {
				// Most files have nothing to change: they are not written at all.
				if (renameInLibrary(await this.app.vault.cachedRead(file), names) === null) continue;
				await this.app.vault.process(file, (text) => {
					for (const icon of parseLibrary(text) ?? []) {
						const key = this.key(icon);
						if (names.has(key) && !before.has(key)) before.set(key, icon.name);
					}
					return renameInLibrary(text, names) ?? text;
				});
			} catch (error) {
				failed++;
				logError("[overpowered-canvas] writing icon names failed", error);
			}
		}
		return { before, failed };
	}

	key(icon: LibraryIcon): string {
		let key = this.keys.get(icon);
		if (!key) this.keys.set(icon, (key = iconKey(icon)));
		return key;
	}

	picture(icon: LibraryIcon): Picture {
		let picture = this.pictures.get(icon);
		if (!picture) this.pictures.set(icon, (picture = icon.symbol ? drawSymbol(icon.symbol) : toPicture(icon.elements)));
		return picture;
	}

	/** Is a library with these drawings anywhere in the vault already? */
	async has(text: string): Promise<boolean> {
		const icons = parseSymbols(text) ?? parseLibrary(text);
		if (!icons?.length) return false;
		const drawings = this.drawings(icons);
		return (await this.list()).some((l) => this.drawings(l.icons) === drawings);
	}

	/** Keeps a library file in the vault. Null: it is not a library (or an empty one). */
	async import(fileName: string, source: string): Promise<{ file: TFile; icons: number; known: boolean } | null> {
		// Libraries of KiCad 5 and before are kept in the format of today.
		const text = fromLegacy(source) ?? source;
		// Told apart by what is in it, whatever the file is called.
		const symbols = parseSymbols(text);
		const parsed = symbols ?? parseLibrary(text);
		if (!parsed?.length) return null;
		const extension = symbols ? SYMBOLS_EXTENSION : LIBRARY_EXTENSION;
		const icons = parsed.length;
		const drawings = this.drawings(parsed);
		const { vault } = this.app;
		await ensureFolder(this.app, this.folder);
		const base = safeName(fileName.replace(/\.[^.]*$/, "")) || "Library";
		for (let i = 1; ; i++) {
			const path = `${this.folder}/${base}${i > 1 ? ` ${i}` : ""}.${extension}`;
			const there = vault.getAbstractFileByPath(path);
			if (!there) return { file: await vault.create(path, symbols ? packSymbols(text) : text), icons, known: false };
			if (there instanceof TFile && this.drawings(parse(extension, await vault.cachedRead(there)) ?? []) === drawings) return { file: there, icons, known: true };
		}
	}

	/** Adds descriptions to a library kept here. False: there is none of that name. */
	async describe(fileName: string, docs: ReadonlyMap<string, SymbolDocs>): Promise<boolean> {
		const file = this.app.vault.getAbstractFileByPath(`${this.folder}/${safeName(fileName.replace(/\.[^.]*$/, ""))}.${SYMBOLS_EXTENSION}`);
		if (!(file instanceof TFile)) return false;
		const text = await this.app.vault.read(file);
		const next = addDocs(text, docs);
		if (next !== text) await this.app.vault.modify(file, next);
		return true;
	}

	private get jointPath(): string {
		return `${this.folder}/Junction.svg`;
	}
	hasJoint(): boolean {
		return !!this.app.vault.getAbstractFileByPath(this.jointPath);
	}
	async joint(): Promise<TFile> {
		const there = this.app.vault.getAbstractFileByPath(this.jointPath);
		if (there instanceof TFile) return there;
		await ensureFolder(this.app, this.folder);
		return this.app.vault.create(this.jointPath, '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><circle cx="20" cy="20" r="6" fill="#808080"/></svg>');
	}
	async removeJoint(): Promise<void> {
		const there = this.app.vault.getAbstractFileByPath(this.jointPath);
		if (there instanceof TFile) await this.app.fileManager.trashFile(there);
	}

	remove(library: Library): Promise<void> {
		return this.app.fileManager.trashFile(library.file);
	}

	/** A library with the pictures made from it, and the libraries' folder when nothing is left in it. */
	async removeAll(file: TFile): Promise<void> {
		const { vault, fileManager } = this.app;
		const icons = vault.getAbstractFileByPath(`${this.folder}/${file.basename}`);
		await fileManager.trashFile(file);
		if (icons instanceof TFolder) await fileManager.trashFile(icons);
		const root = vault.getAbstractFileByPath(this.folder);
		if (root instanceof TFolder && !root.children.length) await fileManager.trashFile(root);
	}

	/** A symbol a card came from; null when its library is gone. */
	async symbol(lib: string, name: string, unit = 0): Promise<{ library: Library; symbol: KicadSymbol; title: string } | null> {
		for (const library of await this.list()) {
			if (library.file.basename !== lib || library.file.extension !== SYMBOLS_EXTENSION) continue;
			const icon = library.icons.find((i) => i.symbol?.name === name && i.symbol.unit === unit);
			if (icon?.symbol) return { library, symbol: icon.symbol, title: icon.name || name };
		}
		return null;
	}

	/** A picture as an SVG file of the vault, made the first time it is used. */
	async fileOf(library: Library, name: string, svg: string): Promise<TFile> {
		const { vault } = this.app;
		const folder = `${this.folder}/${library.file.basename}`;
		await ensureFolder(this.app, folder);
		const base = safeName(name) || "Icon";
		for (let i = 1; ; i++) {
			const path = `${folder}/${base}${i > 1 ? ` ${i}` : ""}.svg`;
			const there = vault.getAbstractFileByPath(path);
			if (!there) return vault.create(path, svg);
			if (there instanceof TFile && (await vault.cachedRead(there)) === svg) return there;
		}
	}
}
