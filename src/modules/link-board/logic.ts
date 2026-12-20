// Pure builders of boards made from notes' links and from folders (unit-tested).
import type { CanvasEdgeData, CanvasNodeData } from "../../data/json-canvas";

export interface Size {
	width: number;
	height: number;
}

export interface LinkSource {
	/** Files a note links to / files that link to it, as vault paths. */
	out(path: string): string[];
	in(path: string): string[];
}

export interface LinkBoardOptions {
	depth: number;
	incoming: boolean;
	outgoing: boolean;
	max: number;
	card: Size;
	rtl: boolean;
	newId(): string;
}

export interface BoardData {
	nodes: CanvasNodeData[];
	edges: CanvasEdgeData[];
}

const GAP_X = 160;
const GAP_Y = 40;

/**
 * The note in the middle; what it links to on one side, what links to it on the other, each step
 * of depth one column further. A note appears once, where it is first reached. Edges run the way
 * the links do, and links between the notes shown are drawn too.
 */
export function linkBoard(center: string, source: LinkSource, opts: LinkBoardOptions): BoardData {
	const column = new Map<string, number>([[center, 0]]);
	const columns = new Map<number, string[]>([[0, [center]]]);
	const walk = (next: (p: string) => string[], sign: 1 | -1) => {
		let level = [center];
		for (let d = 1; d <= opts.depth; d++) {
			const found: string[] = [];
			for (const p of level)
				for (const q of next(p)) {
					if (column.has(q) || column.size >= opts.max) continue;
					column.set(q, d * sign);
					found.push(q);
				}
			if (!found.length) return;
			columns.set(d * sign, found);
			level = found;
		}
	};
	if (opts.outgoing) walk((p) => source.out(p), 1);
	if (opts.incoming) walk((p) => source.in(p), -1);

	const ids = new Map<string, string>();
	const nodes: CanvasNodeData[] = [];
	const { width, height } = opts.card;
	for (const [col, paths] of columns) {
		const total = paths.length * height + (paths.length - 1) * GAP_Y;
		paths.forEach((path, i) => {
			const id = opts.newId();
			ids.set(path, id);
			const x = col * (width + GAP_X) * (opts.rtl ? -1 : 1);
			nodes.push({ id, type: "file", file: path, x, y: Math.round(i * (height + GAP_Y) - total / 2 + height / 2), width, height, ...(path === center ? { color: "6" } : {}) });
		});
	}
	const edges: CanvasEdgeData[] = [];
	for (const [from, fromNode] of ids)
		for (const to of new Set(source.out(from))) {
			const toNode = ids.get(to);
			if (!toNode || to === from) continue;
			const step = column.get(to)! - column.get(from)!;
			const ahead = step === 0 ? null : step > 0 !== opts.rtl ? (["right", "left"] as const) : (["left", "right"] as const);
			edges.push({ id: opts.newId(), fromNode, toNode, fromSide: ahead?.[0] ?? "bottom", toSide: ahead?.[1] ?? "top", toEnd: "arrow" });
		}
	return { nodes, edges };
}

interface Box extends Size {
	x: number;
	y: number;
}

/** Moves each box down past what is in its way: the boxes already there, then the ones placed before it. */
export function slideFree<T extends Box>(boxes: readonly T[], taken: readonly Box[], gap = GAP_Y): T[] {
	const there: Box[] = [...taken];
	return boxes.map((b) => {
		const out = { ...b };
		for (;;) {
			const hit = there.find((o) => out.x < o.x + o.width && o.x < out.x + out.width && out.y < o.y + o.height && o.y < out.y + out.height);
			if (!hit) break;
			out.y = Math.round(hit.y + hit.height + gap);
		}
		there.push(out);
		return out;
	});
}

export interface FolderEntry {
	name: string;
	/** Files: vault path. */
	path?: string;
	children?: FolderEntry[];
}

export interface FolderBoardOptions {
	card: Size;
	columns: number;
	max: number;
	rtl: boolean;
	newId(): string;
}

const PAD = 40;
const HEAD = 20;

/** Each folder a group, its files in a grid inside it, its folders as groups below them. */
export function folderBoard(root: FolderEntry, opts: FolderBoardOptions): BoardData {
	const nodes: CanvasNodeData[] = [];
	let left = opts.max;
	const place = (folder: FolderEntry, x: number, y: number): Size => {
		const group: CanvasNodeData = { id: opts.newId(), type: "group", label: folder.name, x, y, width: 0, height: 0 };
		nodes.push(group);
		const files = (folder.children ?? []).filter((c) => c.path !== undefined).slice(0, Math.max(0, left));
		left -= files.length;
		const { width: w, height: h } = opts.card;
		files.forEach((f, i) => {
			nodes.push({ id: opts.newId(), type: "file", file: f.path!, x: x + PAD + (i % opts.columns) * (w + HEAD), y: y + PAD + Math.floor(i / opts.columns) * (h + HEAD), width: w, height: h });
		});
		const used = Math.min(files.length, opts.columns);
		let width = used ? used * (w + HEAD) - HEAD : w;
		let bottom = files.length ? Math.ceil(files.length / opts.columns) * (h + HEAD) - HEAD : 0;
		// Folders in rows, about as wide as the files above them or three folders.
		let rowX = 0;
		let rowH = 0;
		let rowY = bottom ? bottom + PAD : 0;
		let inRow = 0;
		for (const sub of (folder.children ?? []).filter((c) => c.path === undefined)) {
			if (left <= 0) break;
			const size = place(sub, x + PAD + rowX, y + PAD + rowY);
			rowX += size.width + PAD;
			rowH = Math.max(rowH, size.height);
			width = Math.max(width, rowX - PAD);
			bottom = Math.max(bottom, rowY + rowH);
			if (++inRow === 3) {
				rowY += rowH + PAD;
				rowX = rowH = inRow = 0;
			}
		}
		group.width = width + PAD * 2;
		group.height = Math.max(bottom, h) + PAD * 2;
		return { width: group.width, height: group.height };
	};
	const { width } = place(root, 0, 0);
	if (opts.rtl) for (const n of nodes) n.x = width - n.x - n.width;
	return { nodes, edges: [] };
}
