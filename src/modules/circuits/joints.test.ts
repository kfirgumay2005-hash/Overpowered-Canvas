import { describe, expect, it } from "vitest";
import type { CanvasEdgeData } from "../../data/json-canvas";
import { mergeWires, splitWire } from "./joints";

const wire: CanvasEdgeData = { id: "w", fromNode: "a", fromSide: "right", toNode: "b", toSide: "left", toEnd: "none", label: "SDA", color: "1", "x-opc": { route: "orthogonal", pins: { from: "1", to: "2" } } };
const tap = { x: 40, y: 0, segment: 0, from: "left", to: "right" } as const;

describe("splitWire and mergeWires", () => {
	it("cuts a wire in two, and puts it back as it was", () => {
		const [one, two] = splitWire(wire, tap, "j", "w2");
		expect(one).toEqual({ ...wire, toNode: "j", toSide: "left", "x-opc": { route: "orthogonal", pins: { from: "1", to: "left" } } });
		expect(two).toEqual({ id: "w2", fromNode: "j", fromSide: "right", fromEnd: "none", toNode: "b", toSide: "left", toEnd: "none", color: "1", "x-opc": { route: "orthogonal", pins: { from: "right", to: "2" } } });
		expect(mergeWires(one, two, "j", tap)).toEqual(wire);
		expect(mergeWires(two, one, "j", tap)).toEqual(wire);
	});
	it("shares out the bends and the arrowheads", () => {
		const bent: CanvasEdgeData = { ...wire, toEnd: "arrow", "x-opc": { pins: { from: "1", to: "2" }, waypoints: [[10, 0], [10, 50], [90, 50]] } };
		const [one, two] = splitWire(bent, { ...tap, x: 40, y: 50, segment: 2 }, "j", "w2");
		expect([one.toEnd, two.toEnd]).toEqual(["none", "arrow"]);
		expect([one, two].map((e) => (e["x-opc"] as { waypoints: unknown }).waypoints)).toEqual([[[10, 0], [10, 50]], [[90, 50]]]);
		expect(mergeWires(one, two, "j", { x: 40, y: 50 })).toMatchObject({ toEnd: "arrow", "x-opc": { waypoints: [[10, 0], [10, 50], [40, 50], [90, 50]] } });
	});
	it("joins wires that both lead to the dot, or both away from it", () => {
		const to = (id: string, fromNode: string): CanvasEdgeData => ({ id, fromNode, fromSide: "top", toNode: "j", toSide: "left", toEnd: "none", "x-opc": { pins: { from: "1", to: "left" } } });
		expect(mergeWires(to("x", "a"), to("y", "b"), "j", tap)).toMatchObject({ id: "x", fromNode: "a", toNode: "b", toEnd: "none", "x-opc": { pins: { from: "1", to: "1" } } });
		const away = (id: string, toNode: string): CanvasEdgeData => ({ id, fromNode: "j", fromSide: "left", toNode, toSide: "top", toEnd: "none", "x-opc": { pins: { from: "left", to: "1" } } });
		expect(mergeWires(away("x", "a"), away("y", "b"), "j", tap)).toMatchObject({ id: "x", fromNode: "a", toNode: "b", fromEnd: "none", toEnd: "none" });
		expect(mergeWires(to("x", "a"), to("y", "a"), "j", tap)).toBeNull();
	});
});
