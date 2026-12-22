/**
 * KiCad symbol libraries (.kicad_sym) → symbols with their pins, drawn as SVG pictures. One
 * millimetre grid step of KiCad (1.27) is 20 canvas units, so pins land on the canvas grid. A library
 * is somebody else's file: every number, color and text of it is checked before it goes into the SVG.
 * Pure, unit-tested.
 */
import type { SymbolPin, SymbolTurn } from "../../data/schema";
import type { EdgeSide } from "../../data/json-canvas";
import { esc, iconName, type LibraryIcon, type Picture } from "./excalidraw";

type S = string | S[];
type Pt = [number, number];

export interface KicadSymbol {
	/** Its name in the library. */
	name: string;
	/** The part of a component made of several (a chip with four gates), 1-based; 0: the only one. */
	unit: number;
	/** What its labels start with: "R" of R1. */
	ref: string;
	/** A power symbol: known by its name (GND, +5V). */
	power: boolean;
	shapes: Shape[];
	pins: Pin[];
	showNames: boolean;
	showNumbers: boolean;
	/** Room between a pin and its name inside the body; 0: the name is above the pin. */
	nameGap: number;
}

/** "none", "tint", "solid", or a color. */
type Fill = string;
type Shape =
	| { k: "line"; pts: Pt[]; w: number; fill: Fill }
	| { k: "curve"; pts: Pt[]; w: number; fill: Fill }
	| { k: "arc"; pts: [Pt, Pt, Pt]; w: number; fill: Fill }
	| { k: "circle"; at: Pt; r: number; w: number; fill: Fill }
	| { k: "text"; at: Pt; text: string; size: number; angle: 0 | 90; h: Align; v: VAlign };
type Align = "left" | "center" | "right";
type VAlign = "top" | "center" | "bottom";

interface Pin {
	id: string;
	/** The end wires connect to. */
	at: Pt;
	/** Away from the body. */
	out: Pt;
	length: number;
	style: string;
	name: string;
	hidden: boolean;
	/** Meant to stay unconnected. (Left out otherwise: names given to icons go by what is drawn.) */
	nc?: true;
}

/** Canvas units per millimetre. */
const SCALE = 20 / 1.27;
/** Boxes end on this step, so a symbol that snaps to the grid keeps its pins on it. */
const STEP = 20;
const TEXT = 20;
const MAX_ITEMS = 5000;
/** Readable on light and dark boards alike. */
const INK = "#c25450";
const NAME = "#2f9494";

/** Reads "(a (b c) "d")" lists; null when the parentheses don't fit. */
export function readLists(text: string): S[] | null {
	const root: S[] = [];
	const stack: S[][] = [root];
	const token = /"(?:[^"\\]|\\.)*"|[()]|[^\s()"]+/g;
	for (let m = token.exec(text); m; m = token.exec(text)) {
		const s = m[0];
		const top = stack[stack.length - 1]!;
		if (s === "(") {
			if (stack.length > 60) return null;
			const list: S[] = [];
			top.push(list);
			stack.push(list);
		} else if (s === ")") {
			if (stack.length === 1) return null;
			stack.pop();
		} else top.push(s.charCodeAt(0) === 34 ? s.slice(1, -1).replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c)) : s);
	}
	return stack.length === 1 ? root : null;
}

const lists = (list: S[], name: string): S[][] => list.filter((x): x is S[] => Array.isArray(x) && x[0] === name);
const child = (list: S[] | undefined, name: string): S[] | undefined => list?.find((x): x is S[] => Array.isArray(x) && x[0] === name);
const word = (list: S[] | undefined, i = 1): string => (typeof list?.[i] === "string" ? list[i] : "");
const mm = (x: S | undefined): number => {
	const n = typeof x === "string" ? Number(x) : 0;
	return Number.isFinite(n) ? Math.max(-1e4, Math.min(1e4, n)) : 0;
};
const px = (x: S | undefined): number => r2(mm(x) * SCALE);
const r2 = (n: number) => Math.round(n * 100) / 100 + 0;
/** KiCad's y goes up, ours down. */
const point = (list: S[] | undefined): Pt => [px(list?.[1]), -px(list?.[2]) + 0];
/** Newer files say (hide yes), older ones just hide. */
const hides = (list: S[] | undefined): boolean => !!list && (list.includes("hide") || word(child(list, "hide")) === "yes");

const width = (list: S[]): number => {
	const w = px(child(child(list, "stroke"), "width"));
	// 0 is KiCad's own default; below it nothing is drawn.
	return w < 0 ? 0 : w || 2.4;
};
const fillOf = (list: S[]): Fill => {
	const fill = child(list, "fill");
	const type = word(child(fill, "type"));
	if (type === "background") return "tint";
	if (type === "outline") return "solid";
	const c = type === "color" ? child(fill, "color") : undefined;
	if (!c) return "none";
	const [r, g, b] = [1, 2, 3].map((i) => Math.max(0, Math.min(255, Math.round(mm(c[i])))));
	return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, mm(c[4] ?? "1")))})`;
};

function shapeOf(list: S[]): Shape | null {
	const base = { w: width(list), fill: fillOf(list) };
	switch (list[0]) {
		case "polyline":
		case "bezier": {
			const pts = lists(child(list, "pts") ?? [], "xy").slice(0, MAX_ITEMS).map(point);
			if (pts.length < 2) return null;
			return list[0] === "bezier" && pts.length === 4 ? { k: "curve", pts, ...base } : { k: "line", pts, ...base };
		}
		case "rectangle": {
			const [ax, ay] = point(child(list, "start"));
			const [bx, by] = point(child(list, "end"));
			return { k: "line", pts: [[ax, ay], [bx, ay], [bx, by], [ax, by], [ax, ay]], ...base };
		}
		case "circle":
			return { k: "circle", at: point(child(list, "center")), r: Math.abs(px(child(list, "radius")?.[1])), ...base };
		case "arc":
			return child(list, "mid") ? { k: "arc", pts: [point(child(list, "start")), point(child(list, "mid")), point(child(list, "end"))], ...base } : null;
		case "text": {
			const at = child(list, "at");
			const effects = child(list, "effects");
			if (hides(effects) || hides(list) || !word(list).trim()) return null;
			const justify = child(effects, "justify") ?? [];
			// Tenths of a degree here, unlike everywhere else in the file.
			const angle = Math.abs(Math.round(mm(at?.[3]) / (Math.abs(mm(at?.[3])) >= 360 ? 10 : 1))) % 180;
			return {
				k: "text",
				at: point(at),
				text: word(list).slice(0, 200),
				size: Math.max(2, Math.min(400, px(child(child(effects, "font"), "size")?.[1]) || TEXT)),
				angle: angle === 90 ? 90 : 0,
				h: justify.includes("left") ? "left" : justify.includes("right") ? "right" : "center",
				v: justify.includes("top") ? "top" : justify.includes("bottom") ? "bottom" : "center",
			};
		}
	}
	return null;
}

function pinOf(list: S[]): Pin {
	const at = child(list, "at");
	const a = (mm(at?.[3]) * Math.PI) / 180;
	const name = word(child(list, "name"));
	return {
		id: word(child(list, "number")).slice(0, 40),
		at: point(at),
		out: [-Math.round(Math.cos(a)) + 0, Math.round(Math.sin(a)) + 0],
		length: Math.max(0, px(child(list, "length")?.[1])),
		style: word(list, 2),
		name: name === "~" ? "" : name.slice(0, 200),
		hidden: hides(list),
		...(word(list) === "no_connect" ? { nc: true as const } : {}),
	};
}

export const SYMBOLS_EXTENSION = "kicad_sym";

/** "A", "B" … "Z", "AA": how KiCad counts the parts of a component. */
const letter = (n: number): string => (n > 26 ? letter(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** The symbols of a library file; null when it isn't one. Symbols with nothing to draw are left out. */
export function parseSymbols(text: string): LibraryIcon[] | null {
	if (!/^\uFEFF?\s*\(\s*kicad_symbol_lib\b/.test(text)) return null;
	const lib = readLists(text)?.[0];
	if (!Array.isArray(lib)) return null;
	const all = new Map(lists(lib, "symbol").map((s) => [word(s), s]));
	return [...all].flatMap(([name, own]) => {
		// A symbol that extends another has its drawing and pins, with names of its own.
		let from = own;
		for (let i = 0; i < 10 && child(from, "extends"); i++) from = all.get(word(child(from, "extends"))) ?? [];
		const parts = lists(from, "symbol").flatMap((part) => {
			const m = /_(\d+)_(\d+)$/.exec(word(part));
			// Drawing style 2 is the same component drawn in another way.
			return m && Number(m[2]) <= 1 ? [{ unit: Number(m[1]), part }] : [];
		});
		const units = Math.min(200, Math.max(1, ...parts.map((p) => p.unit)));
		const names = child(from, "pin_names");
		const reference = [...lists(own, "property"), ...lists(from, "property")].find((p) => word(p) === "Reference");
		const power = !!child(from, "power");
		const says = (name: string) => word([...lists(own, "property"), ...lists(from, "property")].find((p) => word(p) === name && word(p, 2)), 2).trim().slice(0, 500);
		const about = says("Description");
		const tags = says("ki_keywords");
		const base = {
			name,
			ref: word(reference, 2).replace(/[^\p{L}]/gu, "").slice(0, 10),
			power,
			showNames: !hides(names),
			showNumbers: !hides(child(from, "pin_numbers")),
			nameGap: names && child(names, "offset") ? px(child(names, "offset")?.[1]) : 8,
		};
		return Array.from({ length: units }, (_, i): LibraryIcon | null => {
			const mine = parts.filter((p) => p.unit === 0 || p.unit === i + 1).flatMap((p) => p.part.slice(2).filter((x): x is S[] => Array.isArray(x)));
			const shapes = mine.slice(0, MAX_ITEMS).map(shapeOf).filter((x): x is Shape => !!x);
			const pins = uniquePins(lists(mine, "pin").slice(0, MAX_ITEMS).map(pinOf), power);
			if (!shapes.length && !pins.length) return null;
			const symbol: KicadSymbol = { ...base, unit: units > 1 ? i + 1 : 0, shapes, pins };
			return { name: iconName(units > 1 ? `${name} ${letter(i + 1)}` : name), elements: [symbol as unknown as Record<string, unknown>], symbol, ...(about ? { about } : {}), ...(tags ? { tags } : {}) };
		}).filter((x): x is LibraryIcon => !!x);
	});
}

/** One pin for each place, each with a number of its own. Hidden ones only count where nothing else does. */
function uniquePins(pins: Pin[], power: boolean): Pin[] {
	const shown = pins.filter((p) => !p.hidden);
	const places = new Set<string>();
	const ids = new Set<string>();
	return (power || !shown.length ? pins : shown)
		.filter((p) => !places.has(p.at.join()) && places.add(p.at.join()))
		.map((p, i) => {
			const number = p.id || String(i + 1);
			let id = number;
			for (let n = 2; ids.has(id); n++) id = `${number}#${n}`;
			ids.add(id);
			return { ...p, id };
		});
}

export interface Drawn extends Picture {
	pins: SymbolPin[];
	/** The symbol's own origin inside the picture: what it turns around. */
	origin: Pt;
}

/** The symbol as a picture, turned clockwise and (before that) mirrored left to right. Its text stays readable. */
export function drawSymbol(symbol: KicadSymbol, turn: SymbolTurn = 0, mirror = false): Drawn {
	const move = ([x, y]: Pt): Pt => {
		const mx = mirror ? -x : x;
		return turn === 90 ? [-y + 0, mx] : turn === 180 ? [-mx + 0, -y + 0] : turn === 270 ? [y, -mx + 0] : [mx, y];
	};
	const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	const add = (x: number, y: number, by = 0) => {
		box.minX = Math.min(box.minX, x - by);
		box.minY = Math.min(box.minY, y - by);
		box.maxX = Math.max(box.maxX, x + by);
		box.maxY = Math.max(box.maxY, y + by);
	};
	const p = ([x, y]: Pt) => `${r2(x)} ${r2(y)}`;

	/** Text at a place of the finished picture; upright text reads from the bottom up. */
	const write = (at: Pt, text: string, size: number, upright: boolean, h: Align, v: VAlign, color: string): string => {
		const plain = text.replace(/[~_^]\{([^{}]*)\}/g, "$1");
		const long = plain.length * size * 0.58;
		const from = h === "left" ? 0 : h === "right" ? -long : -long / 2;
		const top = v === "top" ? 0 : v === "bottom" ? -size : -size / 2;
		for (const [x, y] of [[from, top], [from + long, top + size]] as Pt[]) add(...(upright ? ([at[0] + y, at[1] - x] as Pt) : ([at[0] + x, at[1] + y] as Pt)));
		// "~{RESET}" has a line above it.
		const body = text
			.split(/(~\{[^{}]*\})/)
			.map((part) => (/^~\{.*\}$/.test(part) ? `<tspan text-decoration="overline">${esc(part.slice(2, -1))}</tspan>` : esc(part.replace(/[_^]\{([^{}]*)\}/g, "$1"))))
			.join("");
		return `<text transform="translate(${p(at)})${upright ? " rotate(-90)" : ""}" y="${r2(top + size * 0.84)}" font-size="${r2(size)}" fill="${color}" text-anchor="${h === "left" ? "start" : h === "right" ? "end" : "middle"}" xml:space="preserve">${body}</text>`;
	};
	const paint = (w: number, fill: Fill) =>
		`${w ? `stroke="${INK}" stroke-width="${r2(w)}"` : ""} fill="${fill === "tint" || fill === "solid" ? INK : fill}"${fill === "tint" ? ' fill-opacity="0.1"' : ""}`;

	const draw = (s: Shape): string => {
		if (s.k === "circle") {
			const at = move(s.at);
			add(...at, s.r + s.w / 2);
			return `<circle cx="${r2(at[0])}" cy="${r2(at[1])}" r="${r2(s.r)}" ${paint(s.w, s.fill)}/>`;
		}
		if (s.k === "text") {
			const [ox, oy] = move([0, 0]);
			const to = (d: Pt): Pt => {
				const [x, y] = move(d);
				return [x - ox, y - oy];
			};
			const dir = to(s.angle ? [0, -1] : [1, 0]);
			const up = to(s.angle ? [-1, 0] : [0, -1]);
			const upright = Math.abs(dir[1]) > 0.5;
			const back = upright ? dir[1] > 0 : dir[0] < 0;
			const over = upright ? up[0] > 0 : up[1] > 0;
			const h = back && s.h !== "center" ? (s.h === "left" ? "right" : "left") : s.h;
			const v = over && s.v !== "center" ? (s.v === "top" ? "bottom" : "top") : s.v;
			return write(move(s.at), s.text, s.size, upright, h, v, INK);
		}
		const pts = s.pts.map(move);
		if (s.k === "arc") {
			const [a, m, b] = pts as [Pt, Pt, Pt];
			const arc = circleThrough(a, m, b);
			if (arc) {
				for (const q of arc.reach) add(...q, s.w / 2);
				return `<path d="M${p(a)}A${r2(arc.r)} ${r2(arc.r)} 0 ${arc.large ? 1 : 0} ${arc.sweep ? 1 : 0} ${p(b)}" ${paint(s.w, s.fill)}/>`;
			}
		}
		for (const q of pts) add(...q, s.w / 2);
		return `<path d="${s.k === "curve" ? `M${p(pts[0]!)}C${pts.slice(1).map(p).join(" ")}` : `M${pts.map(p).join("L")}`}" ${paint(s.w, s.fill)}/>`;
	};

	const drawPin = (pin: Pin): string => {
		const tip = move(pin.at);
		const out = move(pin.out);
		const along = (from: Pt, d: number, side = 0): Pt => [from[0] - out[0] * d - out[1] * side, from[1] - out[1] * d + out[0] * side];
		const end = along(tip, pin.length);
		add(...tip);
		let body = "";
		const inverted = pin.style.startsWith("inverted");
		if (inverted) {
			const c = along(end, -8);
			add(...c, 9);
			body += `<circle cx="${r2(c[0])}" cy="${r2(c[1])}" r="8" ${paint(2.4, "none")}/>`;
		}
		if (/clock/.test(pin.style)) body += `<path d="M${p(along(end, 0, 9))}L${p(along(end, 12))}L${p(along(end, 0, -9))}" ${paint(2.4, "none")}/>`;
		if (/_low$/.test(pin.style)) body += `<path d="M${p(along(end, -20))}L${p(along(end, -20, out[0] ? -out[0] * 10 : -10))}L${p(end)}" ${paint(2.4, "none")}/>`;
		if (pin.style === "non_logic" || pin.style === "no_connect") body += `<path d="M${p(along(tip, -6, -6))}L${p(along(tip, 6, 6))}M${p(along(tip, 6, -6))}L${p(along(tip, -6, 6))}" ${paint(2.4, "none")}/>`;
		if (pin.length) body += `<path d="M${p(tip)}L${p(inverted ? along(end, -16) : end)}" ${paint(2.4, "none")} stroke-linecap="butt"/>`;
		const upright = out[0] === 0;
		const mid = along(tip, pin.length / 2);
		// Beside the line, on the side that is up when the text is read.
		const beside = (d: number): Pt => (upright ? [mid[0] + d, mid[1]] : [mid[0], mid[1] + d]);
		const named = symbol.showNames && !!pin.name;
		if (named && symbol.nameGap > 0) body += write(along(end, symbol.nameGap), pin.name, TEXT, upright, (upright ? out[1] > 0 : out[0] < 0) ? "left" : "right", "center", NAME);
		else if (named) body += write(beside(-3), pin.name, TEXT, upright, "center", "bottom", NAME);
		if (symbol.showNumbers && pin.length) body += named && symbol.nameGap <= 0 ? write(beside(3), pin.id.replace(/#\d+$/, ""), TEXT * 0.8, upright, "center", "top", INK) : write(beside(-3), pin.id.replace(/#\d+$/, ""), TEXT * 0.8, upright, "center", "bottom", INK);
		return body;
	};

	// What is filled goes below the lines on it.
	const shapes = [...symbol.shapes].sort((a, b) => Number(b.k !== "text" && b.fill === "tint") - Number(a.k !== "text" && a.fill === "tint"));
	const body = shapes.map(draw).join("") + symbol.pins.map(drawPin).join("");
	const minX = Math.floor(box.minX / STEP) * STEP;
	const minY = Math.floor(box.minY / STEP) * STEP;
	const w = Math.max(STEP, Math.ceil(box.maxX / STEP) * STEP - minX);
	const h = Math.max(STEP, Math.ceil(box.maxY / STEP) * STEP - minY);
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}" stroke-linecap="round" stroke-linejoin="round" font-family="Arial, Helvetica, sans-serif">${body}</svg>`;
	const pins = symbol.pins.map((pin): SymbolPin => {
		const [x, y] = move(pin.at);
		return [pin.id, r2(x - minX), r2(y - minY), sideOf(move(pin.out))];
	});
	return { svg, width: w, height: h, pins, origin: [-minX + 0, -minY + 0] };
}

const sideOf = ([x, y]: Pt): EdgeSide => (x > 0 ? "right" : x < 0 ? "left" : y < 0 ? "top" : "bottom");

/** The arc from a over m to b: its circle, how SVG calls it, and the points its box must hold. Null: a straight line. */
function circleThrough(a: Pt, m: Pt, b: Pt): { r: number; large: boolean; sweep: boolean; reach: Pt[] } | null {
	const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
	if (Math.abs(d) < 0.01) return null;
	const sq = ([x, y]: Pt) => x * x + y * y;
	const cx = (sq(a) * (m[1] - b[1]) + sq(m) * (b[1] - a[1]) + sq(b) * (a[1] - m[1])) / d;
	const cy = (sq(a) * (b[0] - m[0]) + sq(m) * (a[0] - b[0]) + sq(b) * (m[0] - a[0])) / d;
	const r = Math.hypot(a[0] - cx, a[1] - cy);
	const angle = ([x, y]: Pt) => Math.atan2(y - cy, x - cx);
	const turn = (from: number, to: number) => (((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
	const start = angle(a);
	const sweep = turn(start, angle(m)) <= turn(start, angle(b));
	const span = sweep ? turn(start, angle(b)) : turn(angle(b), start);
	const first = sweep ? start : angle(b);
	const reach: Pt[] = [a, b];
	for (let i = 0; i < 4; i++) if (turn(first, (i * Math.PI) / 2) <= span) reach.push([cx + r * Math.round(Math.cos((i * Math.PI) / 2)), cy + r * Math.round(Math.sin((i * Math.PI) / 2))]);
	return { r, large: span > Math.PI, sweep, reach };
}

/** The file without the white space that lines it up: a third to a half of a library is just that. KiCad reads both. */
export const packSymbols = (text: string): string => text.replace(/"(?:[^"\\]|\\.)*"|\s+/g, (s) => (s.charCodeAt(0) === 34 ? s : " ")).trim();
