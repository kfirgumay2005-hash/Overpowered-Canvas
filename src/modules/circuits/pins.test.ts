import { describe, expect, it } from "vitest";
import type { SymbolInfo, SymbolPin } from "../../data/schema";
import { labelPlace, nearestPin, pinPlaces } from "./pins";

const symbol = (...pins: SymbolPin[]): SymbolInfo => ({ w: 40, h: 120, lib: "L", name: "R", pins });

describe("pins", () => {
	it("follow the card's place and size", () => {
		expect(pinPlaces({ x: 100, y: 200, width: 80, height: 240 }, symbol(["1", 20, 0, "top"], ["2", 20, 120, "bottom"]))).toEqual([
			{ id: "1", side: "top", x: 140, y: 200 },
			{ id: "2", side: "bottom", x: 140, y: 440 },
		]);
	});
	it("are found by the nearest, within reach", () => {
		const pins = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
		expect(nearestPin(pins, { x: 6, y: 0 }, 8)).toBe(pins[1]);
		expect(nearestPin(pins, { x: 30, y: 0 }, 8)).toBeUndefined();
	});
	it("leave a side for the label", () => {
		expect(labelPlace(symbol(["1", 20, 0, "top"], ["2", 20, 120, "bottom"]))).toBe("right");
		expect(labelPlace(symbol(["1", 0, 60, "left"], ["2", 40, 60, "right"]))).toBe("top");
		expect(labelPlace(symbol(["1", 20, 0, "top"]))).toBe("bottom");
		expect(labelPlace(symbol(["1", 0, 0, "left"], ["2", 0, 0, "right"], ["3", 0, 0, "top"], ["4", 0, 0, "bottom"]))).toBe("corner");
	});
});
