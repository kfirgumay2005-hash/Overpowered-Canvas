/** The libraries of the vault: `.excalidrawlib` files and the icons placed from them, in the plugin's folder. */
import { normalizePath, TFile, TFolder, type App } from "obsidian";
import { ensureFolder } from "../../settings/files-folder";
import { iconKey, parseLibrary, toPicture, type LibraryIcon, type Picture } from "./excalidraw";

export const LIBRARY_EXTENSION = "excalidrawlib";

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
	private readonly parsed = new Map<string, { mtime: number; icons: LibraryIcon[]; text: string }>();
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
		const files = this.app.vault.getFiles().filter((f) => f.extension === LIBRARY_EXTENSION);
		files.sort((a, b) => Number(own(b)) - Number(own(a)) || a.basename.localeCompare(b.basename, undefined, { numeric: true }));
		const out: Library[] = [];
		const shown = new Set<string>();
		for (const file of files) {
			let known = this.parsed.get(file.path);
			if (known?.mtime !== file.stat.mtime) {
				const text = await this.app.vault.cachedRead(file);
				known = { mtime: file.stat.mtime, icons: parseLibrary(text) ?? [], text };
				this.parsed.set(file.path, known);
			}
			// The same library kept in two places is shown once; Excalidraw's own one may still be empty.
			if (!own(file) && (!known.icons.length || shown.has(known.text))) continue;
			shown.add(known.text);
			out.push({ file, name: libraryTitle(file.basename), icons: known.icons, own: own(file) });
		}
		return out;
	}

	/** Is this file the picture of an icon placed from a library? */
	isIcon(path: string): boolean {
		return path.startsWith(`${this.folder}/`) && path.endsWith(".svg");
	}

	key(icon: LibraryIcon): string {
		let key = this.keys.get(icon);
		if (!key) this.keys.set(icon, (key = iconKey(icon)));
		return key;
	}

	picture(icon: LibraryIcon): Picture {
		let picture = this.pictures.get(icon);
		if (!picture) this.pictures.set(icon, (picture = toPicture(icon.elements)));
		return picture;
	}

	/** Keeps a library file in the vault. Null: it is not a library (or an empty one). */
	async import(fileName: string, text: string): Promise<{ file: TFile; icons: number; known: boolean } | null> {
		const icons = parseLibrary(text)?.length ?? 0;
		if (!icons) return null;
		const { vault } = this.app;
		await ensureFolder(this.app, this.folder);
		const base = safeName(fileName.replace(/\.[^.]*$/, "")) || "Library";
		for (let i = 1; ; i++) {
			const path = `${this.folder}/${base}${i > 1 ? ` ${i}` : ""}.${LIBRARY_EXTENSION}`;
			const there = vault.getAbstractFileByPath(path);
			if (!there) return { file: await vault.create(path, text), icons, known: false };
			if (there instanceof TFile && (await vault.cachedRead(there)) === text) return { file: there, icons, known: true };
		}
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

	/** The icon as an SVG file of the vault, made the first time it is used. */
	async fileOf(library: Library, name: string, icon: LibraryIcon): Promise<TFile> {
		const { vault } = this.app;
		const folder = `${this.folder}/${library.file.basename}`;
		await ensureFolder(this.app, folder);
		const { svg } = this.picture(icon);
		const base = safeName(name) || "Icon";
		for (let i = 1; ; i++) {
			const path = `${folder}/${base}${i > 1 ? ` ${i}` : ""}.svg`;
			const there = vault.getAbstractFileByPath(path);
			if (!there) return vault.create(path, svg);
			if (there instanceof TFile && (await vault.cachedRead(there)) === svg) return there;
		}
	}
}
