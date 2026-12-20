import { describe, expect, it } from "vitest";
import { bestSplit, inReadingOrder, mergeTexts, noteName, splitText } from "./logic";

describe("splitText", () => {
	it("cuts at headings and keeps what is under each", () => {
		expect(splitText("# A\none\n\n# B\ntwo\n## C\nthree", "headings")).toEqual(["# A\none", "# B\ntwo\n## C\nthree"]);
	});
	it("ignores headings and list marks inside code", () => {
		const text = "```\n# not a heading\n- nor an item\n```";
		expect(bestSplit(text)).toBeNull();
	});
	it("cuts at list items, with what hangs under them and without their bullets", () => {
		expect(splitText("- one\n  - under\n- two\n- [ ] task", "list")).toEqual(["one\n- under", "two", "- [ ] task"]);
	});
	it("never loses a word or a link", () => {
		const text = "Intro [[book.pdf#page=3|p. 3]]\n\n- one ![[pic.png]]\n- two\n\nAfter";
		for (const mode of ["headings", "list", "paragraphs"] as const) {
			const words = (s: string) => s.replace(/^[-\s]+/gm, "").split(/\s+/).filter(Boolean).join(" ");
			expect(words(splitText(text, mode).join("\n"))).toBe(words(text));
		}
	});
	it("picks the way that fits", () => {
		expect(bestSplit("# A\n\n# B")).toBe("headings");
		expect(bestSplit("- a\n- b")).toBe("list");
		expect(bestSplit("a\n\nb")).toBe("paragraphs");
		expect(bestSplit("a\nb")).toBeNull();
	});
});

it("merges texts as paragraphs", () => expect(mergeTexts(["a\n", "  ", "b"])).toBe("a\n\nb"));

it("reads rows in the direction of the text", () => {
	const at = (id: string, x: number, y: number) => ({ id, x, y, width: 100, height: 60 });
	const cards = [at("c", 0, 200), at("b", 200, 10), at("a", 0, 0)];
	expect(inReadingOrder(cards, false).map((c) => c.id)).toEqual(["a", "b", "c"]);
	expect(inReadingOrder(cards, true).map((c) => c.id)).toEqual(["b", "a", "c"]);
});

it("names a note after its first line", () => {
	expect(noteName("\n## **Plan**: a/b [[x|the note]]\nmore")).toBe("Plan a b the note");
	expect(noteName("- [ ] buy milk")).toBe("buy milk");
	expect(noteName("   ")).toBe("");
});
