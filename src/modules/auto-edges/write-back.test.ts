import { expect, it } from "vitest";
import { edgeChanges, withLink, type NoteEdge } from "./logic";

const e = (from: string, to: string, label = ""): NoteEdge => ({ id: `${from}${to}`, from, to, label, fromNode: `n${from}`, toNode: `n${to}` });
const prop = (l: string) => l || "related";
const cards = new Set(["na", "nb", "nc"]);

it("adds a drawn edge, removes a deleted one, moves a renamed one", () => {
	expect(edgeChanges([], [e("a", "b")], cards, prop)).toEqual([{ path: "a", property: "related", target: "b", add: true }]);
	expect(edgeChanges([e("a", "b")], [], cards, prop)).toEqual([{ path: "a", property: "related", target: "b", add: false }]);
	expect(edgeChanges([e("a", "b")], [e("a", "b", "author")], cards, prop).map((c) => [c.property, c.add])).toEqual([["author", true], ["related", false]]);
	expect(edgeChanges([e("a", "b")], [e("a", "b")], cards, prop)).toEqual([]);
});
it("keeps the link when the card itself was deleted", () => expect(edgeChanges([e("a", "z")], [], cards, prop)).toEqual([]));
it("changes only its own link in the property", () => {
	const isB = (l: string) => l === "B";
	expect(withLink(["[[A]]", "text"], "[[B]]", isB, true)).toEqual(["[[A]]", "text", "[[B]]"]);
	expect(withLink(["[[A]]", "[[B|x]]"], "", isB, false)).toEqual(["[[A]]"]);
	expect(withLink("[[A]]", "[[B]]", isB, true)).toEqual(["[[A]]", "[[B]]"]);
	expect(withLink(["[[B]]"], "[[B]]", isB, true)).toBeNull();
	expect(withLink(undefined, "", isB, false)).toBeNull();
});
