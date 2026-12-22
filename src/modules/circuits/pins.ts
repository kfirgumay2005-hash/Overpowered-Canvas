/** Where the pins of circuit symbols are on the board. */
import type { EdgeSide } from "../../data/json-canvas";
import { SCHEMA_KEY, type SymbolInfo } from "../../data/schema";
import { readNode } from "../../data/validate";
import type { CanvasNodeLike, Point } from "../../internals/types";

export interface PinPlace extends Point {
	id: string;
	/** The side a wire leaves it on. */
	side: EdgeSide;
}

type Box = Pick<CanvasNodeLike, "x" | "y" | "width" | "height">;

export const symbolOf = (node: CanvasNodeLike): SymbolInfo | undefined => (node.unknownData[SCHEMA_KEY] ? readNode(node.unknownData[SCHEMA_KEY]).symbol : undefined);

export const pinPlaces = (box: Box, symbol: SymbolInfo): PinPlace[] =>
	symbol.pins.map(([id, x, y, side]) => ({ id, side, x: box.x + (x * box.width) / symbol.w, y: box.y + (y * box.height) / symbol.h }));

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
