import { describe, expect, it } from "vitest";
import { embedLinks, fitRegion, formatView, parseSize, parseView, pickLink, resizeRegion, rewriteLink, zoomRegion } from "./logic";

describe("the view in the link", () => {
	it("reads what it writes", () => {
		for (const spec of [{ region: { x: -120, y: 40, width: 800, height: 600 }, page: "" }, { region: null, page: "" }, { region: null, page: "ab12" }, { region: { x: 0, y: 0, width: 1, height: 2 }, page: "p-1" }]) expect(parseView(formatView(spec))).toEqual(spec);
	});
	it("leaves other links alone", () => {
		for (const s of ["", undefined, "#abc123", "#^block", "#view", "#view=1,2,3", "#Heading view=fit"]) expect(parseView(s)).toBeNull();
	});
	it("reads sizes", () => {
		expect(parseSize("600x400")).toEqual({ width: 600, height: 400 });
		expect(parseSize("600")).toEqual({ width: 600 });
		expect(parseSize("a caption")).toBeNull();
		expect(parseSize("0")).toBeNull();
	});
});

describe("the link in the note", () => {
	const spec = { region: { x: 1, y: 2, width: 3, height: 4 }, page: "" };
	it("changes only the view and the size", () => {
		const text = "a ![[x/b.canvas#view=fit|My map|300x200]] b";
		const link = embedLinks(text)[0]!;
		expect(text.slice(link.from, link.to)).toBe("![[x/b.canvas#view=fit|My map|300x200]]");
		expect(rewriteLink(link, spec, { width: 500, height: 300 })).toBe("![[x/b.canvas#view=1,2,3,4|My map|500x300]]");
		expect(rewriteLink(link, spec, null)).toBe("![[x/b.canvas#view=1,2,3,4|My map]]");
	});
	it("keeps the escaped bar of a table", () => {
		const link = embedLinks("| ![[b.canvas\\|300]] |")[0]!;
		expect(link.target).toBe("b.canvas");
		expect(rewriteLink(link, spec, { width: 200, height: 100 })).toBe("![[b.canvas#view=1,2,3,4\\|200x100]]");
	});
	it("picks the link that is meant, or none", () => {
		const text = "![[b.canvas]]\n![[c.canvas]]\n![[b.canvas|9]]\n[[b.canvas]]";
		expect(pickLink(text, "b.canvas", { start: 0, at: 28 })?.parts).toEqual(["9"]);
		expect(pickLink(text, "b.canvas", { start: 0, nth: 1 })?.from).toBe(28);
		expect(pickLink(text, "b.canvas", { start: 14, end: 28 })).toBeNull();
		expect(pickLink(text, "b.canvas", { start: 0, nth: 2 })).toBeNull();
		expect(pickLink(text, "d.canvas", { start: 0 })).toBeNull();
	});
});

describe("the part shown", () => {
	const r = { x: 0, y: 0, width: 200, height: 100 };
	it("fits the whole part into the box", () => {
		expect(fitRegion(r, { width: 100, height: 100 })).toEqual({ x: 0, y: -50, width: 200, height: 200 });
	});
	it("shows more of the board in a larger box, at the same zoom", () => {
		const from = { width: 400, height: 200 };
		expect(resizeRegion(r, from, { width: 600, height: 300 }, false)).toEqual({ x: 0, y: 0, width: 300, height: 150 });
		expect(resizeRegion(r, from, { width: 600, height: 200 }, true)).toEqual({ x: -100, y: 0, width: 300, height: 100 });
	});
	it("zooms around the pointer", () => {
		expect(zoomRegion(r, 2, { x: 0.5, y: 0.5 })).toEqual({ x: 50, y: 25, width: 100, height: 50 });
		expect(zoomRegion(r, 2, { x: 0, y: 0 })).toEqual({ x: 0, y: 0, width: 100, height: 50 });
	});
});
