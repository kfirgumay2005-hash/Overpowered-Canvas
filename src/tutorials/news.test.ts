import { describe, expect, it } from "vitest";
import { TUTORIALS } from "./catalog";
import { noteNewTutorials } from "./news";

const state = (o = {}) => ({ done: [] as string[], known: [] as string[], fresh: [] as string[], unread: false, ...o });

describe("noteNewTutorials", () => {
	it("has no news for a new installation", () => {
		const s = state();
		expect(noteNewTutorials(s, ["basics", "x"], true)).toEqual([]);
		expect(s).toEqual(state({ known: ["basics", "x"] }));
	});
	it("finds what an update added, once", () => {
		const s = state();
		expect(noteNewTutorials(s, ["basics", "x"], false)).toEqual(["x"]);
		expect(s).toMatchObject({ fresh: ["x"], unread: true });
		s.unread = false;
		expect(noteNewTutorials(s, ["basics", "x"], false)).toBeNull();
		expect(noteNewTutorials(s, ["basics", "x", "y"], false)).toEqual(["y"]);
		expect(s).toMatchObject({ fresh: ["x", "y"], unread: true });
	});
	it("leaves out what is done already (on another device)", () => {
		expect(noteNewTutorials(state({ done: ["x"] }), ["basics", "x"], false)).toEqual([]);
	});
	it("remembers tutorials an older version doesn't have", () => {
		const s = state({ known: ["basics", "x"] });
		expect(noteNewTutorials(s, ["basics"], false)).toBeNull();
		expect(s.known).toContain("x");
	});
	it("has every tutorial id once", () => {
		const ids = TUTORIALS.map((t) => t.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
