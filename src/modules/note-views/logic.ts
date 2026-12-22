/**
 * The link of a board shown in a note: `![[board.canvas#view=x,y,width,height|600x400]]`. The part
 * of the board is in the subpath and the size in the note is where Obsidian keeps a picture's
 * size, so renaming the canvas keeps the link, and without the plugin it is an ordinary embed of
 * the canvas. Pure, unit-tested.
 */
export interface Region {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface ViewSpec {
	/** The part of the board shown; null: all of it. */
	region: Region | null;
	/** The page of the canvas shown ("" = the main page). */
	page: string;
}

export interface ViewSize {
	width: number;
	/** Absent: follows from the part shown. */
	height?: number;
}

export const MIN_WIDTH = 120;
export const MIN_HEIGHT = 80;

const NUM = "-?\\d+(?:\\.\\d+)?";
const VIEW = new RegExp(`^#view=(?:fit|(${NUM}),(${NUM}),(${NUM}),(${NUM}))(?:,page=([\\w-]+))?$`);

export function parseView(subpath: string | undefined): ViewSpec | null {
	const m = VIEW.exec((subpath ?? "").trim());
	if (!m) return null;
	const page = m[5] ?? "";
	if (m[1] === undefined) return { region: null, page };
	const [x, y, width, height] = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
	return width > 0 && height > 0 ? { region: { x, y, width, height }, page } : { region: null, page };
}

export function formatView({ region, page }: ViewSpec): string {
	const r = region;
	return `#view=${r ? [r.x, r.y, Math.max(1, r.width), Math.max(1, r.height)].map(Math.round).join(",") : "fit"}${page ? `,page=${page}` : ""}`;
}

export function parseSize(text: string | null | undefined): ViewSize | null {
	const m = /^\s*(\d+)(?:x(\d+))?\s*$/.exec(text ?? "");
	if (!m || Number(m[1]) === 0) return null;
	return { width: Number(m[1]), ...(m[2] && Number(m[2]) ? { height: Number(m[2]) } : {}) };
}

export const formatSize = (s: ViewSize) => (s.height ? `${Math.round(s.width)}x${Math.round(s.height)}` : String(Math.round(s.width)));

export interface EmbedLink {
	/** Offsets of the whole `![[…]]` in the text. */
	from: number;
	to: number;
	target: string;
	/** What follows the target, split at the bars. */
	parts: string[];
	/** The bar as written: `\|` inside a table. */
	bar: string;
}

export function embedLinks(text: string): EmbedLink[] {
	return [...text.matchAll(/!\[\[([^[\]|]*?)((?:\\?\|[^[\]|]*?)*)\]\]/g)].map((m) => ({
		from: m.index,
		to: m.index + m[0].length,
		target: m[1]!.trim(),
		parts: m[2] ? m[2].split(/\\?\|/).slice(1) : [],
		bar: m[2]?.startsWith("\\") ? "\\|" : "|",
	}));
}

export const sizeOf = (link: EmbedLink): ViewSize | null => parseSize(link.parts[link.parts.length - 1]);

/** The link with another part of the board and another size; a caption it has stays. */
export function rewriteLink(link: EmbedLink, spec: ViewSpec, size: ViewSize | null): string {
	const path = link.target.split("#")[0]!;
	const parts = sizeOf(link) ? link.parts.slice(0, -1) : link.parts;
	return `![[${[path + formatView(spec), ...parts, ...(size ? [formatSize(size)] : [])].join(link.bar)}]]`;
}

/**
 * Which of the links to `target` is meant: the one starting at `at` exactly, else the `nth` one
 * from `start` on (up to `end`). Null rather than a guess when it isn't there.
 */
export function pickLink(text: string, target: string, where: { start: number; end?: number; at?: number; nth?: number }): EmbedLink | null {
	const same = embedLinks(text).filter((l) => l.target === target);
	const exact = same.find((l) => l.from === where.at);
	if (exact) return exact;
	return same.filter((l) => l.from >= where.start && l.from < (where.end ?? Infinity))[where.nth ?? 0] ?? null;
}

/** `region` grown around its middle to the proportions of a box, so all of it is seen in the box. */
export function fitRegion(region: Region, box: { width: number; height: number }): Region {
	const scale = Math.min(box.width / region.width, box.height / region.height);
	const width = box.width / scale;
	const height = box.height / scale;
	return { x: region.x - (width - region.width) / 2, y: region.y - (height - region.height) / 2, width, height };
}

/** The box resized: the zoom stays and more (or less) of the board shows; the side not dragged stays. */
export function resizeRegion(region: Region, from: { width: number; height: number }, to: { width: number; height: number }, fromRight: boolean): Region {
	const k = region.width / from.width;
	const width = to.width * k;
	return { x: fromRight ? region.x + region.width - width : region.x, y: region.y, width, height: to.height * k };
}

/** Zoomed by `factor` (above 1: closer) around a point given as a share of the box (0–1). */
export function zoomRegion(region: Region, factor: number, at: { x: number; y: number }): Region {
	const width = Math.min(200_000, Math.max(20, region.width / factor));
	const k = width / region.width;
	return { x: region.x + region.width * at.x * (1 - k), y: region.y + region.height * at.y * (1 - k), width, height: region.height * k };
}
