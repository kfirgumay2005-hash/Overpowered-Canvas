/** Where the pins of circuit symbols are on the board. */
import type { EdgeSide } from "../../data/json-canvas";
import { SCHEMA_KEY, type SymbolInfo } from "../../data/schema";
import { readNode } from "../../data/validate";
import type { CanvasNodeLike, Point } from "../../internals/types";

export interface PinPlace extends Point {
	id: string;
	/** The side a wire leaves it on. */
	side: EdgeSide;
	/** On a dot where wires meet: any other side will do too. */
	free?: boolean;
}

type Box = Pick<CanvasNodeLike, "x" | "y" | "width" | "height">;

export const symbolOf = (node: CanvasNodeLike): SymbolInfo | undefined => (node.unknownData[SCHEMA_KEY] ? readNode(node.unknownData[SCHEMA_KEY]).symbol : undefined);

export const pinPlaces = (box: Box, symbol: SymbolInfo): PinPlace[] =>
	symbol.pins.map(([id, x, y, side]) => ({ id, side, ...(symbol.joint ? { free: true } : {}), x: box.x + (x * box.width) / symbol.w, y: box.y + (y * box.height) / symbol.h }));

/** One pin of a card; undefined when it has no such pin (or isn't a symbol). */
export function pinOf(node: CanvasNodeLike, id: string | undefined): PinPlace | undefined {
	const symbol = id === undefined ? undefined : symbolOf(node);
	const pin = symbol?.pins.find((p) => p[0] === id);
	return symbol && pin && pinPlaces(node, { ...symbol, pins: [pin] })[0];
}

export function nearestPin<T extends Point>(pins: readonly T[], at: Point, within: number): T | undefined {
	let best: T | undefined;
	let far = within;
	for (const pin of pins) {
		const d = Math.hypot(pin.x - at.x, pin.y - at.y);
		if (d <= far) [best, far] = [pin, d];
	}
	return best;
}

export type LabelPlace = "right" | "top" | "bottom" | "left" | "corner";

/** The label goes where no wire comes out; when there are pins all around, above the corner. */
export function labelPlace(symbol: SymbolInfo): LabelPlace {
	const taken = new Set(symbol.pins.map((p) => p[3]));
	// A symbol with one pin (GND, +5V) has its name at the other end.
	if (symbol.pins.length === 1) return ({ top: "bottom", bottom: "top", left: "right", right: "left" } as const)[symbol.pins[0]![3]];
	return (["right", "top", "bottom", "left"] as const).find((side) => !taken.has(side)) ?? "corner";
}

/** The card of a dot where wires meet: two grid steps, so that its middle, where its pins are, stays on the grid when it is moved. The pins are called by their sides. */
export const JOINT = 40;
export const jointInfo = (): SymbolInfo => ({ w: JOINT, h: JOINT, lib: "", name: "", joint: true, pins: (["left", "right", "top", "bottom"] as const).map((side) => [side, JOINT / 2, JOINT / 2, side]) });

/** The side of a dot for a wire that comes from `p`: one no other wire has, if there is any. */
export function jointSide(at: Point, p: Point, taken: ReadonlySet<string>): EdgeSide {
	const dx = p.x - at.x;
	const dy = p.y - at.y;
	const along = { left: -dx, right: dx, top: -dy, bottom: dy };
	const sides = (Object.keys(along) as EdgeSide[]).sort((a, b) => along[b] - along[a]);
	return sides.find((side) => !taken.has(side)) ?? sides[0]!;
}

export interface Tap extends Point {
	/** Which piece of the line it is on. */
	segment: number;
	/** The sides the two halves of the wire come from. */
	from: EdgeSide;
	to: EdgeSide;
}

/** Where a wire can be joined near `p`: on the line, on the canvas grid as far as the line allows. */
export function tapAt(points: readonly Point[], p: Point, within: number, grid = 20): Tap | undefined {
	let best: Tap | undefined;
	let far = within;
	const between = (v: number, a: number, b: number) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));
	for (let i = 1; i < points.length; i++) {
		const a = points[i - 1]!;
		const b = points[i]!;
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const len = dx * dx + dy * dy;
		if (!len) continue;
		const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
		const at = { x: a.x + dx * k, y: a.y + dy * k };
		const d = Math.hypot(at.x - p.x, at.y - p.y);
		if (d > far || (best && d === far)) continue;
		if (!dy) at.x = between(Math.round(at.x / grid) * grid, a.x, b.x);
		else if (!dx) at.y = between(Math.round(at.y / grid) * grid, a.y, b.y);
		const flat = Math.abs(dx) >= Math.abs(dy);
		const [from, to]: [EdgeSide, EdgeSide] = flat ? (dx > 0 ? ["left", "right"] : ["right", "left"]) : dy > 0 ? ["top", "bottom"] : ["bottom", "top"];
		best = { ...at, segment: i - 1, from, to };
		far = d;
	}
	return best;
}
