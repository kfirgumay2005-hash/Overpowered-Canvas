import { describe, expect, it } from "vitest";
import { type Box, wireRoute } from "./routing";

const box = (x: number, y: number, w: number, h: number): Box => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });
const path = (...args: Parameters<typeof wireRoute>) => wireRoute(...args).map((p) => `${p.x},${p.y}`).join(" ");

describe("wireRoute", () => {
	it("is a straight line between pins that face each other", () => {
		expect(path({ x: 0, y: 0 }, "bottom", { x: 0, y: 200 }, "top")).toBe("0,0 0,200");
	});
	it("turns once when it can", () => {
		expect(path({ x: 400, y: 60 }, "bottom", { x: 380, y: 120 }, "right", [box(380, -60, 40, 120), box(140, 40, 240, 160)])).toBe("400,60 400,120 380,120");
	});
	it("goes round the symbols instead of through them", () => {
		// From the bottom of a transistor to a ground whose pin is on top.
		expect(path({ x: 520, y: 400 }, "bottom", { x: 300, y: 340 }, "top", [box(400, 240, 160, 160), box(260, 340, 80, 60)])).toBe("520,400 520,420 360,420 360,320 300,320 300,340");
		// To a pin on the far side of a chip.
		const far = wireRoute({ x: 400, y: 60 }, "bottom", { x: 140, y: 120 }, "left", [box(380, -60, 40, 120), box(140, 40, 240, 160)]);
		for (let i = 1; i < far.length - 1; i++) {
			const [p, q] = [far[i - 1]!, far[i]!];
			expect(Math.max(p.x, q.x) > 140 && Math.min(p.x, q.x) < 380 && Math.max(p.y, q.y) > 40 && Math.min(p.y, q.y) < 200).toBe(false);
		}
	});
	it("leaves pins straight ahead, also when they are close or off the grid", () => {
		for (const sa of ["left", "right", "top", "bottom"] as const)
			for (const sb of ["left", "right", "top", "bottom"] as const)
				for (const [x, y] of [[7, 3], [0, 40], [-300, 5.5]] as const) {
					const pts = wireRoute({ x: 0, y: 0 }, sa, { x, y }, sb);
					expect([pts[0], pts.at(-1)]).toEqual([{ x: 0, y: 0 }, { x, y }]);
					const [p, q] = [pts[1]!, pts.at(-2)!];
					expect({ left: p.x < 0, right: p.x > 0, top: p.y < 0, bottom: p.y > 0 }[sa]).toBe(true);
					expect({ left: q.x < x, right: q.x > x, top: q.y < y, bottom: q.y > y }[sb]).toBe(true);
				}
	});
	it("comes to a dot from the side it is meant to, unless that is a detour", () => {
		const dot = { x: 200, y: 0 };
		expect(path({ x: 0, y: 0 }, "right", dot, "left", [], 20, { b: true })).toBe("0,0 200,0");
		expect(path({ x: 200, y: 200 }, "top", dot, "bottom", [], 20, { b: true })).toBe("200,200 200,0");
		// Moved to the other side of it.
		expect(path({ x: 400, y: 0 }, "left", dot, "left", [], 20, { b: true })).toBe("400,0 200,0");
		expect(path(dot, "left", { x: 400, y: 0 }, "left", [], 20, { a: true })).toBe("200,0 400,0");
	});
});
