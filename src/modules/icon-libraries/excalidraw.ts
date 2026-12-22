/**
 * Excalidraw library files (.excalidrawlib, versions 1 and 2) → SVG pictures that look the way
 * Excalidraw draws them: the same rough.js strokes from each element's own seed, the same rules
 * for corners, hachures, arrowheads and pen strokes. A library is somebody else's file: every
 * number, color and text of it is checked before it goes into the SVG. Pure, unit-tested.
 */
import { getStroke } from "perfect-freehand";
import { RoughGenerator } from "roughjs/bin/generator";
import type { KicadSymbol } from "./kicad";
import type { Drawable, Op, Options } from "roughjs/bin/core";

type Raw = Record<string, unknown>;
type Pt = [number, number];

export interface LibraryIcon {
	/** Empty when the library gives none. */
	name: string;
	elements: Raw[];
	/** A symbol of a KiCad library: it has pins, and is drawn by kicad.ts. */
	symbol?: KicadSymbol;
	/** What the library says it is, and more words to find it by. */
	about?: string;
	tags?: string;
}

export interface Picture {
	svg: string;
	width: number;
	height: number;
}

const isObject = (x: unknown): x is Raw => typeof x === "object" && x !== null && !Array.isArray(x);
const DRAWN: ReadonlySet<unknown> = new Set(["rectangle", "diamond", "ellipse", "line", "arrow", "draw", "freedraw", "text"]);
const MAX_ELEMENTS = 3000;

/** The icons of a library file; null when it isn't one. Items with nothing we can draw are left out. */
export function parseLibrary(text: string): LibraryIcon[] | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isObject(data) || data.type !== "excalidrawlib") return null;
	const items = Array.isArray(data.libraryItems) ? data.libraryItems : Array.isArray(data.library) ? data.library : null;
	if (!items) return null;
	return items.flatMap((item: unknown) => readItem(item) ?? []);
}

function readItem(item: unknown): LibraryIcon | null {
	// Version 1: an item is just its elements.
	const all: unknown = Array.isArray(item) ? item : isObject(item) ? item.elements : null;
	if (!Array.isArray(all)) return null;
	const elements = all.filter((e): e is Raw => isObject(e) && !e.isDeleted && DRAWN.has(e.type)).slice(0, MAX_ELEMENTS);
	const name = isObject(item) && typeof item.name === "string" ? iconName(item.name) : "";
	return elements.length ? { name, elements } : null;
}

/**
 * A library file's text with other names for its icons, by icon key ("": no name); everything else stays.
 * Null: nothing to change. Version 1 files have no room for names, so they become version 2.
 */
export function renameInLibrary(text: string, names: ReadonlyMap<string, string>): string | null {
	if (!parseLibrary(text)) return null;
	const data = JSON.parse(text) as Raw;
	const field = Array.isArray(data.libraryItems) ? "libraryItems" : "library";
	let changed = false;
	let upgraded = false;
	const items = (data[field] as unknown[]).map((item) => {
		const icon = readItem(item);
		const name = icon ? names.get(iconKey(icon)) : undefined;
		if (!icon || name === undefined || name === icon.name) return item;
		changed = true;
		if (Array.isArray(item)) {
			upgraded = true;
			return { status: "unpublished", id: iconKey(icon), created: 1, elements: item as unknown[], name };
		}
		const { name: _old, ...rest } = item as Raw;
		return name ? { ...(item as Raw), name } : rest;
	});
	if (!changed) return null;
	if (upgraded) {
		delete data[field];
		data.version = 2;
		data.libraryItems = items.map((item, i) => (Array.isArray(item) ? { status: "unpublished", id: `item-${i + 1}`, created: 1, elements: item as unknown[] } : item));
	} else data[field] = items;
	return JSON.stringify(data, null, /^\s*\{\r?\n([ \t]+)/.exec(text)?.[1]);
}

/** Tells an icon by its drawing, so the name a user gave it holds after a new import or in another copy of the library. */
export function iconKey(icon: LibraryIcon): string {
	const text = JSON.stringify(icon.elements);
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const c = text.charCodeAt(i);
		a = Math.imul(a ^ c, 2654435761);
		b = Math.imul(b ^ c, 1597334677);
	}
	return `i${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** An icon's name as typed, in the form it is kept. */
export const iconName = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, 80);

// ---------- values out of the file ----------

const LIMIT = 1e6;
const num = (x: unknown, fallback = 0): number => (typeof x === "number" && Number.isFinite(x) ? Math.max(-LIMIT, Math.min(LIMIT, x)) : fallback);
const color = (x: unknown, fallback: string): string => (typeof x === "string" && /^(#[0-9a-f]{3,8}|[a-z]{3,30}|(rgb|hsl)a?\([\d.,%\s/]{3,40}\))$/i.test(x) ? x : fallback);
const points = (e: Raw): Pt[] => (Array.isArray(e.points) ? e.points.filter((p): p is number[] => Array.isArray(p) && p.length >= 2).map((p): Pt => [num(p[0]), num(p[1])]) : []);
export const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[^\t\n\x20-\uFFFF]/g, "");
const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------- drawing like Excalidraw ----------

const generator = new RoughGenerator();
const isLinear = (e: Raw) => e.type === "line" || e.type === "arrow" || e.type === "draw";
/** Older files have `strokeSharpness`, newer ones `roundness`. */
const isRound = (e: Raw) => (isObject(e.roundness) ? true : e.roundness === undefined && e.strokeSharpness === "round");
const LOOP_GAP = 8;
const isLoop = (pts: Pt[]) => pts.length >= 3 && Math.hypot(pts[0]![0] - pts[pts.length - 1]![0], pts[0]![1] - pts[pts.length - 1]![1]) <= LOOP_GAP;

function cornerRadius(side: number, e: Raw): number {
	if (!isObject(e.roundness) || e.roundness.type !== 3) return side * 0.25;
	const fixed = num(e.roundness.value, 32);
	return side <= fixed / 0.25 ? side * 0.25 : fixed;
}

/** Small things are drawn calmer, or they would be all wobble. */
function roughnessOf(e: Raw, width: number, height: number): number {
	const roughness = Math.max(0, Math.min(10, num(e.roughness, 1)));
	const max = Math.max(width, height);
	const min = Math.min(width, height);
	if ((min >= 20 && max >= 50) || (min >= 15 && isRound(e) && e.type !== "ellipse" && !isLinear(e)) || (isLinear(e) && max >= 50)) return roughness;
	return Math.min(roughness / (max < 10 ? 3 : 2), 2.5);
}

const FILLS: ReadonlySet<unknown> = new Set(["hachure", "cross-hatch", "solid", "zigzag"]);

function optionsOf(e: Raw, width: number, height: number, continuous: boolean, filled: boolean): Options {
	const sw = Math.max(0.1, Math.min(200, num(e.strokeWidth, 1)));
	const plain = e.strokeStyle !== "dashed" && e.strokeStyle !== "dotted";
	const fill = color(e.backgroundColor, "transparent");
	return {
		seed: Math.abs(Math.round(num(e.seed, 1))) || 1,
		strokeLineDash: plain ? undefined : e.strokeStyle === "dashed" ? [8, 8 + sw] : [1.5, 6 + sw],
		disableMultiStroke: !plain,
		strokeWidth: plain ? sw : sw + 0.5,
		// Never denser than the eye can tell: a huge shape with a hair-thin hachure would freeze the app.
		fillWeight: sw / 2,
		hachureGap: Math.max(sw * 4, Math.max(width, height) / 400),
		roughness: roughnessOf(e, width, height),
		stroke: color(e.strokeColor, "#1e1e1e"),
		preserveVertices: continuous || num(e.roughness, 1) < 2,
		...(filled && fill !== "transparent" ? { fill, fillStyle: FILLS.has(e.fillStyle) ? (e.fillStyle as string) : "hachure" } : {}),
		...(e.type === "ellipse" ? { curveFitting: 1 } : {}),
	};
}

interface Box {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}
const emptyBox = (): Box => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const add = (b: Box, x: number, y: number) => {
	b.minX = Math.min(b.minX, x);
	b.minY = Math.min(b.minY, y);
	b.maxX = Math.max(b.maxX, x);
	b.maxY = Math.max(b.maxY, y);
};

/** The end of an op, walked with its curve so a bulging line is not cut off. */
function walk(ops: Op[], visit: (x: number, y: number) => void): void {
	let x = 0;
	let y = 0;
	for (const { op, data: d } of ops) {
		if (op === "bcurveTo")
			for (let t = 0.2; t < 0.99; t += 0.2) {
				const u = 1 - t;
				const at = (i: number, from: number) => u ** 3 * from + 3 * t * u * u * d[i]! + 3 * t * t * u * d[i + 2]! + t ** 3 * d[i + 4]!;
				visit(at(0, x), at(1, y));
			}
		x = d[d.length - 2]!;
		y = d[d.length - 1]!;
		visit(x, y);
	}
}

function paths(drawable: Drawable, dash: number[] | undefined): string {
	const o = drawable.options;
	// As rough.js has it. An ellipse goes round twice: with "evenodd" it would come out empty.
	const evenodd = ["curve", "polygon", "path"].includes(drawable.shape) ? ' fill-rule="evenodd"' : "";
	return drawable.sets
		.map((set) => {
			const d = generator.opsToPath(set, 2);
			if (!d) return "";
			if (set.type === "path") return `<path d="${d}" stroke="${o.stroke}" stroke-width="${r2(o.strokeWidth)}" fill="none"${dash ? ` stroke-dasharray="${dash.map(r2).join(" ")}"` : ""}/>`;
			if (set.type === "fillPath") return `<path d="${d}" stroke="none" fill="${o.fill}"${evenodd}/>`;
			return `<path d="${d}" stroke="${o.fill}" stroke-width="${r2(o.fillWeight)}" fill="none"/>`;
		})
		.join("");
}

/** An arrowhead at one end of a line: where the line comes from is read off the drawn stroke. */
function arrowhead(e: Raw, pts: Pt[], line: Drawable, end: "start" | "end", options: Options): string {
	const given = end === "start" ? e.startArrowhead : e.endArrowhead;
	const kind = given === undefined && e.type === "arrow" && end === "end" ? "arrow" : given;
	if (typeof kind !== "string" || pts.length < 2) return "";
	const ops = line.sets.find((s) => s.type === "path")?.ops ?? [];
	const curves = ops.filter((o) => o.op === "bcurveTo");
	// Lines are stroked twice; the end of the first or the second pass is the same place.
	const op = end === "start" ? curves[0] : curves[curves.length - 1];
	if (!op) return "";
	const before = ops[ops.indexOf(op) - 1]?.data ?? [0, 0];
	const p0: Pt = [before[before.length - 2]!, before[before.length - 1]!];
	const [c1x, c1y, c2x, c2y, ex, ey] = op.data as [number, number, number, number, number, number];
	const tip: Pt = end === "start" ? p0 : [ex, ey];
	const at = (t: number, a: number, b: number, c: number, d: number) => (1 - t) ** 3 * a + 3 * t * (1 - t) ** 2 * b + 3 * t * t * (1 - t) * c + t ** 3 * d;
	const t = end === "start" ? 0.3 : 0.7;
	const from: Pt = [at(t, p0[0], c1x, c2x, ex), at(t, p0[1], c1y, c2y, ey)];
	const distance = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
	const nx = (tip[0] - from[0]) / distance;
	const ny = (tip[1] - from[1]) / distance;
	const [a, b] = end === "start" ? [pts[0]!, pts[1]!] : [pts[pts.length - 1]!, pts[pts.length - 2]!];
	const length = Math.hypot(a[0] - b[0], a[1] - b[1]);
	const size = Math.min(kind === "arrow" ? 30 : kind.startsWith("diamond") ? 12 : 15, length * (kind.startsWith("diamond") ? 0.25 : 0.5));
	const base: Pt = [tip[0] - nx * size, tip[1] - ny * size];
	const turn = (deg: number): Pt => {
		const r = (deg * Math.PI) / 180;
		return [tip[0] + (base[0] - tip[0]) * Math.cos(r) - (base[1] - tip[1]) * Math.sin(r), tip[1] + (base[0] - tip[0]) * Math.sin(r) + (base[1] - tip[1]) * Math.cos(r)];
	};
	const o: Options = { ...options, strokeLineDash: undefined, disableMultiStroke: true, roughness: Math.min(1, options.roughness ?? 1), fill: undefined };
	const solid = { ...o, fill: kind.endsWith("outline") ? "#ffffff" : o.stroke, fillStyle: "solid" };
	if (kind === "dot" || kind.startsWith("circle")) return paths(generator.circle(tip[0], tip[1], Math.max(2, size / 2 + (o.strokeWidth ?? 1)), { ...solid, roughness: Math.min(0.5, o.roughness!) }), undefined);
	if (kind.startsWith("triangle")) return paths(generator.polygon([tip, turn(25), turn(-25)], solid), undefined);
	if (kind.startsWith("diamond")) return paths(generator.polygon([tip, turn(25), [tip[0] - nx * size * 2, tip[1] - ny * size * 2], turn(-25)], solid), undefined);
	const angle = kind === "bar" ? 90 : 20;
	return [turn(angle), turn(-angle)].map((p) => paths(generator.line(p[0], p[1], tip[0], tip[1], o), undefined)).join("");
}

const FONTS: Record<number, string> = {
	2: "Helvetica, Arial, sans-serif",
	3: "Cascadia, Consolas, Menlo, monospace",
	6: "Nunito, Helvetica, Arial, sans-serif",
	8: "Consolas, Menlo, monospace",
	9: "Helvetica, Arial, sans-serif",
};
/** A picture can't load fonts: the hand-written look comes from what each system has. */
const HAND = "Excalifont, Virgil, 'Segoe Print', 'Bradley Hand', Noteworthy, 'Chalkboard SE', 'Comic Sans MS', cursive";
const RTL = /[\u0591-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

function text(e: Raw, width: number): string {
	const lines = (typeof e.text === "string" ? e.text : "").slice(0, 20_000).replace(/\r\n?/g, "\n").split("\n");
	const size = Math.max(1, Math.min(2000, num(e.fontSize, 20)));
	const lineHeight = size * Math.max(0.5, Math.min(5, num(e.lineHeight, 1.25)));
	const align = e.textAlign === "center" ? "center" : e.textAlign === "right" ? "right" : "left";
	const x = align === "center" ? width / 2 : align === "right" ? width : 0;
	const longest = Math.max(1, ...lines.map((l) => l.length));
	const rest = `font-family="${FONTS[num(e.fontFamily, 1)] ?? HAND}" font-size="${r2(size)}" fill="${color(e.strokeColor, "#1e1e1e")}"`;
	return lines
		.map((line, i) => {
			if (!line.trim()) return "";
			const rtl = RTL.test(line);
			const anchor = align === "center" ? "middle" : (align === "right") !== rtl ? "end" : "start";
			// The element was measured with a font we may not have: each line is held to its share of it.
			const fit = width > 1 && !rtl ? ` textLength="${r2((width * line.length) / longest)}" lengthAdjust="spacingAndGlyphs"` : "";
			return `<text x="${r2(x)}" y="${r2(i * lineHeight + (lineHeight + size * 0.55) / 2)}" ${rest} text-anchor="${anchor}"${rtl ? ' direction="rtl"' : ""}${fit} xml:space="preserve">${esc(line)}</text>`;
		})
		.join("");
}

function penStroke(e: Raw, pts: Pt[]): Pt[] {
	const pressures = Array.isArray(e.pressures) ? e.pressures : [];
	const simulate = e.simulatePressure !== false || !pressures.length;
	const input = simulate ? pts : pts.map(([x, y], i) => [x, y, num(pressures[i], 0.5)]);
	return getStroke(input, { simulatePressure: simulate, size: Math.max(0.1, num(e.strokeWidth, 1)) * 4.25, thinning: 0.6, smoothing: 0.5, streamline: 0.5, easing: (t) => Math.sin((t * Math.PI) / 2), last: true });
}

/** One element, drawn with its own top left corner at 0, 0 (lines: at their first point). */
function draw(e: Raw): { body: string; box: Box; center: Pt } {
	const width = Math.abs(num(e.width));
	const height = Math.abs(num(e.height));
	const box = emptyBox();
	const strokes = (d: Drawable) => {
		for (const set of d.sets) if (set.type === "path") walk(set.ops, (x, y) => add(box, x, y));
	};
	if (isLinear(e) || e.type === "freedraw") {
		const pts = points(e);
		if (!pts.length) pts.push([0, 0]);
		const own = emptyBox();
		for (const p of pts) add(own, ...p);
		const center: Pt = [(own.minX + own.maxX) / 2, (own.minY + own.maxY) / 2];
		if (e.type === "freedraw") {
			const outline = penStroke(e, pts);
			for (const p of outline) add(box, ...p);
			if (!outline.length) add(box, 0, 0);
			const d = outline.map(([x, y], i) => `${i ? "L" : "M"}${r2(x)} ${r2(y)}`).join("");
			const fill = isLoop(pts) && color(e.backgroundColor, "transparent") !== "transparent" ? paths(generator.polygon(pts, { ...optionsOf(e, width, height, false, true), stroke: "none" }), undefined) : "";
			return { body: `${fill}<path d="${d}Z" fill="${color(e.strokeColor, "#1e1e1e")}"/>`, box, center };
		}
		const o = optionsOf(e, width, height, false, isLoop(pts));
		const line = isRound(e) ? generator.curve(pts, o) : o.fill ? generator.polygon(pts, o) : generator.linearPath(pts, o);
		strokes(line);
		for (const p of pts) add(box, ...p);
		const heads = e.type === "arrow" || e.startArrowhead || e.endArrowhead ? arrowhead(e, pts, line, "start", o) + arrowhead(e, pts, line, "end", o) : "";
		if (heads) {
			// Room for heads wider than the line's own box.
			add(box, box.minX - 6, box.minY - 6);
			add(box, box.maxX + 6, box.maxY + 6);
		}
		return { body: paths(line, o.strokeLineDash) + heads, box, center };
	}
	const center: Pt = [width / 2, height / 2];
	add(box, 0, 0);
	add(box, width, height);
	if (e.type === "text") return { body: text(e, width), box, center };
	const round = isRound(e) && e.type !== "ellipse";
	const o = optionsOf(e, width, height, round, true);
	let shape: Drawable;
	if (e.type === "ellipse") shape = generator.ellipse(width / 2, height / 2, width, height, o);
	else if (e.type === "diamond") {
		const tx = Math.floor(width / 2) + 1;
		const ry = Math.floor(height / 2) + 1;
		if (round) {
			const v = cornerRadius(tx, e);
			const h = cornerRadius(ry, e);
			shape = generator.path(
				`M ${tx + v} ${h} L ${width - v} ${ry - h} C ${width} ${ry}, ${width} ${ry}, ${width - v} ${ry + h} L ${tx + v} ${height - h} C ${tx} ${height}, ${tx} ${height}, ${tx - v} ${height - h} L ${v} ${ry + h} C 0 ${ry}, 0 ${ry}, ${v} ${ry - h} L ${tx - v} ${h} C ${tx} 0, ${tx} 0, ${tx + v} ${h}`,
				o,
			);
		} else shape = generator.polygon([[tx, 0], [width, ry], [tx, height], [0, ry]], o);
	} else if (round) {
		const r = cornerRadius(Math.min(width, height), e);
		shape = generator.path(`M ${r} 0 L ${width - r} 0 Q ${width} 0, ${width} ${r} L ${width} ${height - r} Q ${width} ${height}, ${width - r} ${height} L ${r} ${height} Q 0 ${height}, 0 ${height - r} L 0 ${r} Q 0 0, ${r} 0`, o);
	} else shape = generator.rectangle(0, 0, width, height, o);
	strokes(shape);
	return { body: paths(shape, o.strokeLineDash), box, center };
}

/** The elements as one SVG picture, cut to what they cover. */
export function toPicture(elements: Raw[]): Picture {
	const all = emptyBox();
	let body = "";
	for (const e of elements) {
		const drawn = draw(e);
		const x = num(e.x);
		const y = num(e.y);
		const angle = num(e.angle);
		const [cx, cy] = drawn.center;
		const pad = Math.max(0.1, num(e.strokeWidth, 1)) / 2;
		const { minX, minY, maxX, maxY } = drawn.box;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		for (const [px, py] of [[minX - pad, minY - pad], [maxX + pad, minY - pad], [maxX + pad, maxY + pad], [minX - pad, maxY + pad]] as Pt[]) add(all, x + cx + (px - cx) * cos - (py - cy) * sin, y + cy + (px - cx) * sin + (py - cy) * cos);
		const opacity = Math.max(0, Math.min(100, num(e.opacity, 100))) / 100;
		body += `<g transform="translate(${r2(x)} ${r2(y)})${angle ? ` rotate(${r2((angle * 180) / Math.PI)} ${r2(cx)} ${r2(cy)})` : ""}"${opacity < 1 ? ` opacity="${opacity}"` : ""}>${drawn.body}</g>`;
	}
	const width = Math.max(1, Math.ceil(all.maxX - all.minX));
	const height = Math.max(1, Math.ceil(all.maxY - all.minY));
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${r2(all.minX)} ${r2(all.minY)} ${width} ${height}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
	return { svg, width, height };
}
