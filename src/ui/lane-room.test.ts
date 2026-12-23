import { describe, expect, it } from "vitest";
import { laneRoom, type Box } from "./lane-room";

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });
const phone = box(0, 0, 390, 844);
const desktop = box(300, 40, 1500, 940);

describe("laneRoom", () => {
	it("reserves only the edges without controls", () => {
		expect(laneRoom(phone, [])).toEqual({ side: 12, inset: 12, shift: 0, bottom: 0 });
	});
	it("a bottom row takes no side room (it once squeezed the drawing toolbar to 18px)", () => {
		expect(laneRoom(phone, [box(12, 710, 378, 750)])).toEqual({ side: 12, inset: 12, shift: 0, bottom: 134 });
	});
	it("a short bottom row (small controls bar) takes no side room either", () => {
		expect(laneRoom(phone, [box(130, 726, 260, 750)])).toMatchObject({ side: 12, inset: 12, bottom: 118 });
	});
	it("a tall row on a low board (phone held sideways, large controls) still counts as the bottom", () => {
		expect(laneRoom(box(0, 111, 844, 390), [box(12, 216, 832, 296)])).toMatchObject({ side: 12, bottom: 174 });
	});
	it("a column on the right keeps a centered palette clear of it", () => {
		expect(laneRoom(desktop, [box(1450, 52, 1488, 500)])).toEqual({ side: 56, inset: 56, shift: 0, bottom: 0 });
	});
	it("a column on the left does the same", () => {
		expect(laneRoom(desktop, [box(312, 52, 350, 500)])).toEqual({ side: 56, inset: 56, shift: 0, bottom: 0 });
	});
	it("on a narrow board the palette moves away from a wide column", () => {
		const room = laneRoom(box(0, 0, 320, 568), [box(228, 12, 308, 480)]);
		expect(room).toEqual({ side: 98, inset: 55, shift: -43, bottom: 0 });
		// Its right edge ends before the column.
		expect(160 + room.shift + (320 - 2 * room.inset) / 2).toBeLessThanOrEqual(228);
	});
	it("moves the other way for a column on the left", () => {
		expect(laneRoom(box(0, 0, 320, 568), [box(12, 12, 92, 480)])).toMatchObject({ inset: 55, shift: 43 });
	});
	it("never leaves a palette without width", () => {
		for (const width of [120, 200, 320, 390, 430, 844])
			for (const column of [40, 80, 160]) {
				const room = laneRoom(box(0, 0, width, 800), [box(width - 12 - column, 12, width - 12, 700)]);
				expect(width - 2 * room.inset).toBeGreaterThanOrEqual(Math.min(160, width - 24));
			}
	});
	it("ignores hidden controls", () => {
		expect(laneRoom(phone, [box(0, 0, 0, 0)])).toMatchObject({ side: 12, bottom: 0 });
	});
});
