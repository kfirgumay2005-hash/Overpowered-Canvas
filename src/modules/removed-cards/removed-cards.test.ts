import { expect, it } from "vitest";
import type { CanvasNodeData } from "../../data/json-canvas";
import { appendRemoved, removedContents } from "./logic";

const box = { x: 0, y: 0, width: 1, height: 1 };
const text = (id: string, t: string, extra: object = {}): CanvasNodeData => ({ id, type: "text", text: t, ...box, ...extra });

it("lists what is gone, not what was moved, empty or drawn", () => {
	const before = [text("1", "keep"), text("2", "gone"), text("3", "cut"), text("4", " "), text("5", "ink", { "x-opc": { kind: "ink" } }), { id: "6", type: "file", file: "a/b.md", ...box } as CanvasNodeData];
	expect(removedContents(before, [text("1", "edited"), text("9", "cut")])).toEqual(["gone", "[[a/b]]"]);
});
it("adds a section to the note", () => {
	const first = appendRemoved("", "Removed", ["x"], "Monday");
	expect(first).toBe("# Removed\n\n## Monday\n\nx\n");
	expect(appendRemoved(first, "Removed", ["y", "z"], "Tuesday")).toBe("# Removed\n\n## Monday\n\nx\n\n## Tuesday\n\ny\n\n---\n\nz\n");
});
