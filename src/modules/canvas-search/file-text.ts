/**
 * The text inside PDFs (Obsidian's own PDF.js) and pictures (drawings with text in them, and
 * photos and scans through the Text Extractor plugin when it is installed). Read once per version
 * of a file, for as long as Obsidian is open.
 */
import { loadPdfJs, type App, type TFile } from "obsidian";
import { logError } from "../../core/log";

interface PdfDocument {
	numPages: number;
	getPage(n: number): Promise<{ getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>; cleanup(): void }>;
	destroy(): Promise<void>;
}
interface PdfJs {
	getDocument(opts: { data: Uint8Array }): { promise: Promise<PdfDocument> };
}
interface TextExtractor {
	extractText(file: TFile): Promise<string>;
	canFileBeExtracted(path: string): boolean;
}

/** Long books: the first pages are enough to keep the search quick. */
const MAX_PAGES = 400;
interface Entry {
	mtime: number;
	/** Null while it is being read. */
	text: string | null;
	reading: Promise<void>;
}
const cache = new Map<string, Entry>();
let queue: Promise<void> = Promise.resolve();

async function pdfText(app: App, file: TFile): Promise<string> {
	const pdfjs = (await loadPdfJs()) as PdfJs;
	const doc = await pdfjs.getDocument({ data: new Uint8Array(await app.vault.readBinary(file)) }).promise;
	try {
		const pages: string[] = [];
		for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
			const page = await doc.getPage(i);
			pages.push((await page.getTextContent()).items.map((x) => (x.str ?? "") + (x.hasEOL ? "\n" : "")).join(""));
			page.cleanup();
		}
		return pages.join("\n");
	} finally {
		await doc.destroy();
	}
}

async function read(app: App, file: TFile): Promise<string> {
	const ext = file.extension.toLowerCase();
	if (ext === "svg") return [...(await app.vault.cachedRead(file)).matchAll(/<(?:text|tspan|title|desc)\b[^>]*>([^<]+)</g)].map((m) => m[1]).join(" ");
	const extractor = (app as unknown as { plugins?: { plugins?: Record<string, { api?: TextExtractor } | undefined> } }).plugins?.plugins?.["text-extractor"]?.api;
	if (ext === "pdf") {
		const text = await pdfText(app, file);
		// No text in it: a scan.
		return text.trim() || !extractor ? text : extractor.extractText(file);
	}
	return extractor?.canFileBeExtracted(file.path) ? extractor.extractText(file) : "";
}

/** The file's text when it was read before; otherwise starts reading it and calls `ready` once it is. */
export function fileText(app: App, file: TFile, ready: () => void): string {
	const known = cache.get(file.path);
	if (known?.mtime === file.stat.mtime) {
		if (known.text === null) void known.reading.then(ready);
		return known.text ?? "";
	}
	const entry: Entry = { mtime: file.stat.mtime, text: null, reading: Promise.resolve() };
	// One file at a time: a board full of books must not stall Obsidian.
	queue = entry.reading = queue
		.then(() => read(app, file))
		.catch((error: unknown) => {
			logError("[overpowered-canvas] canvas-search: file text", error);
			return "";
		})
		.then((text) => {
			entry.text = text;
		});
	cache.set(file.path, entry);
	void entry.reading.then(ready);
	return "";
}
