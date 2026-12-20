import { expect, it } from "vitest";
import type { CanvasFileData } from "../../data/json-canvas";
import { findFlashcards, splitCard } from "./cards";

const card = (id: string, text: string, x: number, y = 0) => ({ id, type: "text" as const, text, x, y, width: 100, height: 50 });
const data: CanvasFileData = {
	nodes: [{ id: "g", type: "group", label: "Flashcards", x: -50, y: -50, width: 700, height: 300 }, card("1", "Q1\n---\nA1", 0), card("2", "Q2", 200), card("3", "A2", 400), card("4", "Out\n?\nside", 2000), card("5", "alone", 0, 100)],
	edges: [{ id: "e", fromNode: "2", toNode: "3" }],
};
const opts = { groupName: "flashcards", tag: "flashcards" };

it("splits a question from its answer", () => {
	expect(splitCard("Q\n\n?\nA\n---\nmore")).toEqual({ front: "Q", back: "A\n---\nmore" });
	expect(splitCard("---\nonly")).toBeNull();
	expect(splitCard("Really?\nyes")).toBeNull();
});
it("finds cards of the group only, with answers across an arrow", () => {
	expect(findFlashcards("x.canvas", data, opts).map((c) => [c.nodeId, c.front, c.back])).toEqual([["1", "Q1", "A1"], ["2", "Q2", "A2"]]);
});
it("starts over when the answer changes", () => {
	const changed = structuredClone(data);
	changed.nodes![3]!.text = "other";
	const [a, b] = [data, changed].map((d) => findFlashcards("x.canvas", d, opts)[1]!);
	expect(a!.key).toBe(b!.key);
	expect(a!.hash).not.toBe(b!.hash);
});
