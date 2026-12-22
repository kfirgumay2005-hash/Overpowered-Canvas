import { describe, expect, it } from "vitest";
import { iconKey, parseLibrary, renameInLibrary, toPicture } from "./excalidraw";

const rect = { type: "rectangle", x: 10, y: 20, width: 100, height: 60, seed: 7, strokeColor: "#000000", backgroundColor: "#fa5252", fillStyle: "solid", strokeWidth: 1, roughness: 0 };
const lib = (extra: object) => JSON.stringify({ type: "excalidrawlib", ...extra });
const box = (svg: string) => /viewBox="([^"]+)"/.exec(svg)![1]!.split(" ").map(Number) as [number, number, number, number];

describe("parseLibrary", () => {
	it("reads both versions", () => {
		expect(parseLibrary(lib({ version: 2, libraryItems: [{ id: "a", name: " My  icon ", elements: [rect] }] }))).toEqual([{ name: "My icon", elements: [rect] }]);
		expect(parseLibrary(lib({ version: 1, library: [[rect], [rect, rect]] }))?.map((i) => i.elements.length)).toEqual([1, 2]);
	});
	it("refuses other files", () => {
		for (const text of ["", "[]", "{}", "null", lib({}), JSON.stringify({ type: "excalidraw", elements: [rect] })]) expect(parseLibrary(text)).toBeNull();
	});
	it("leaves out what can't be drawn", () => {
		expect(parseLibrary(lib({ libraryItems: [{ elements: [{ type: "image" }, { ...rect, isDeleted: true }] }, null, 5, {}] }))).toEqual([]);
	});
});

describe("iconKey", () => {
	it("knows a drawing by its content, not its name", () => {
		const icon = { name: "a", elements: [rect] };
		expect(iconKey(icon)).toBe(iconKey({ name: "b", elements: [{ ...rect }] }));
		expect(iconKey(icon)).not.toBe(iconKey({ name: "a", elements: [{ ...rect, x: 11 }] }));
	});
});

describe("renameInLibrary", () => {
	const icon = { name: "", elements: [rect] };
	const other = { ...rect, x: 50 };
	const names = (name: string) => new Map([[iconKey(icon), name]]);
	it("changes only the name, and takes it out again", () => {
		const text = JSON.stringify({ type: "excalidrawlib", version: 2, source: "s", libraryItems: [{ id: "a", status: "published", elements: [rect], extra: 1 }, { id: "b", elements: [other], name: "B" }] }, null, 2);
		const named = renameInLibrary(text, names("New"))!;
		expect(named).toBe(text.replace('"extra": 1', '"extra": 1,\n      "name": "New"'));
		expect(renameInLibrary(named, names("New"))).toBeNull();
		expect(renameInLibrary(named, names(""))).toBe(text);
	});
	it("makes room for names in a version 1 file", () => {
		const text = renameInLibrary(lib({ version: 1, library: [[rect], [other]] }), names("New"))!;
		expect(JSON.parse(text)).toMatchObject({ version: 2, libraryItems: [{ name: "New", elements: [rect] }, { elements: [other] }] });
		expect(JSON.parse(text)).not.toHaveProperty("library");
		expect(parseLibrary(text)).toEqual([{ name: "New", elements: [rect] }, { name: "", elements: [other] }]);
	});
	it("leaves other files alone", () => {
		expect(renameInLibrary("{}", names("New"))).toBeNull();
		expect(renameInLibrary(lib({ libraryItems: [{ elements: [other] }] }), names("New"))).toBeNull();
	});
});

describe("toPicture", () => {
	it("draws the same picture every time, around the element", () => {
		const a = toPicture([rect]);
		expect(a).toEqual(toPicture([rect]));
		const [x, y, w, h] = box(a.svg);
		expect(x).toBeLessThanOrEqual(10);
		expect(y).toBeLessThanOrEqual(20);
		expect(x + w).toBeGreaterThanOrEqual(110);
		expect(y + h).toBeGreaterThanOrEqual(80);
		expect(w).toBeLessThan(110);
		expect(a.svg).toContain('fill="#fa5252"');
	});
	it("turns the box with the element", () => {
		const { width, height } = toPicture([{ ...rect, angle: Math.PI / 2 }]);
		expect(height).toBeGreaterThan(width);
	});
	it("draws every kind of element", () => {
		const line = { ...rect, points: [[0, 0], [50, 20], [100, 0]], endArrowhead: "arrow" };
		for (const e of [{ ...rect, type: "ellipse" }, { ...rect, type: "diamond" }, { ...rect, type: "diamond", strokeSharpness: "round" }, { ...rect, roundness: { type: 3 } }, { ...rect, fillStyle: "hachure" }, { ...line, type: "line" }, { ...line, type: "draw", strokeSharpness: "round" }, { ...line, type: "arrow" }, { ...line, type: "arrow", endArrowhead: "triangle", startArrowhead: "dot" }, { ...line, type: "freedraw" }, { ...rect, type: "text", text: "Hi\nthere", fontSize: 20 }]) {
			const { svg, width, height } = toPicture([e]);
			expect(svg, JSON.stringify(e)).toMatch(/<(path|text) /);
			expect(svg).not.toMatch(/NaN|undefined|Infinity/);
			expect(width).toBeGreaterThan(1);
			expect(height).toBeGreaterThan(1);
		}
	});
	it("fills an ellipse, whose outline goes round twice", () => {
		expect(toPicture([{ ...rect, type: "ellipse" }]).svg).not.toContain("evenodd");
		expect(toPicture([{ ...rect, type: "diamond" }]).svg).toContain("evenodd");
	});
	it("survives broken elements", () => {
		for (const e of [{ type: "line" }, { type: "arrow", points: "x" }, { type: "rectangle" }, { type: "ellipse", width: "9", seed: null }, { type: "text" }, { type: "freedraw", points: [[1, 1]] }]) expect(toPicture([e]).svg).not.toMatch(/NaN|undefined|Infinity/);
	});
	it("lets nothing out of the file into the markup", () => {
		const { svg } = toPicture([{ ...rect, strokeColor: '"/><script>', backgroundColor: "url(http://x)" }, { ...rect, type: "text", text: "<script>&\u0001", fontFamily: '"onload="' }]);
		expect(svg).not.toContain("<script");
		expect(svg).not.toContain("http://x");
		expect(svg).not.toContain("onload");
		expect(svg).toContain("&lt;script&gt;&amp;");
	});
	it("does not freeze on a huge hachure", () => {
		const start = performance.now();
		toPicture([{ ...rect, width: 100_000, height: 100_000, fillStyle: "cross-hatch", strokeWidth: 0.1 }]);
		expect(performance.now() - start).toBeLessThan(2000);
	});
});
