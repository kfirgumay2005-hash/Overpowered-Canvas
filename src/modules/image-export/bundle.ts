/** The canvas with everything it needs to open elsewhere: the files on its cards, and what those and the cards' text embed. */
import { TFile, type App } from "obsidian";
import type { CanvasFileData } from "../../data/json-canvas";
import type { ZipEntry } from "./zip";

/** Link targets written in Markdown text: wiki links and embeds, and Markdown links to files. */
export function linksInText(text: string): string[] {
	const plain = text.replace(/```[\s\S]*?```|`[^`\n]*`/g, "");
	const wiki = [...plain.matchAll(/!?\[\[([^\]|#]+)[^\]]*\]\]/g)].map((m) => m[1]!.trim());
	const md = [...plain.matchAll(/!?\[[^\]]*\]\(<?([^)\s>#]+)[^)]*\)/g)].map((m) => m[1]!).filter((u) => !/^[a-z][\w+.-]*:/i.test(u));
	return [...wiki, ...md.map((u) => {
		try {
			return decodeURIComponent(u);
		} catch {
			return u;
		}
	})];
}

/** Files on the cards, what they link to, and what notes embed (not every note they mention), at their vault paths. */
export async function collectFiles(app: App, canvas: TFile): Promise<ZipEntry[]> {
	const { vault, metadataCache } = app;
	const found = new Map<string, TFile>([[canvas.path, canvas]]);
	const queue: TFile[] = [canvas];
	const take = (file: TFile | null) => {
		if (!file || found.has(file.path)) return;
		found.set(file.path, file);
		queue.push(file);
	};
	for (let file = queue.shift(); file; file = queue.shift()) {
		if (file.extension === "canvas") {
			let data: CanvasFileData = {};
			try {
				data = JSON.parse((await vault.cachedRead(file)) || "{}") as CanvasFileData;
			} catch {
				// Goes into the ZIP as it is.
			}
			for (const n of data.nodes ?? []) {
				const onCard = n.file ? vault.getAbstractFileByPath(n.file) : null;
				if (onCard instanceof TFile) take(onCard);
				for (const link of linksInText(n.text ?? "")) take(metadataCache.getFirstLinkpathDest(link, file.path));
			}
			const extra = data["x-opc"] as { background?: { image?: string } } | undefined;
			const picture = extra?.background?.image ? vault.getAbstractFileByPath(extra.background.image) : null;
			if (picture instanceof TFile) take(picture);
		} else if (file.extension === "md") {
			for (const e of metadataCache.getFileCache(file)?.embeds ?? []) take(metadataCache.getFirstLinkpathDest(e.link.split("#")[0]!, file.path));
		}
	}
	return Promise.all([...found.values()].map(async (f) => ({ path: f.path, data: new Uint8Array(await vault.readBinary(f)) })));
}
