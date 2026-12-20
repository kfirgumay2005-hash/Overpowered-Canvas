import { expect, it } from "vitest";
import { keptBy, tagsInText, type FilterCard } from "./logic";

const c = (id: string, over: Partial<FilterCard> = {}): FilterCard => ({ id, color: "", tags: [], group: false, inside: [], ...over });
const cards = [c("g", { group: true, color: "1" }), c("a", { inside: ["g"] }), c("b", { color: "1" }), c("d", { tags: ["work/now"], color: "2", inside: ["h"] }), c("h", { group: true }), c("e", { inside: ["h"] })];
const kept = (f: Partial<Parameters<typeof keptBy>[0]>) => [...keptBy({ colors: [], tags: [], ...f }, cards, [{ from: "a", to: "b" }, { from: "b", to: "d" }])].sort();

it("keeps a matching group with its cards, and the group around a matching card", () => {
	expect(kept({ colors: ["1"] })).toEqual(["a", "b", "g"]);
	expect(kept({ tags: ["Work"] })).toEqual(["d", "h"]);
	expect(kept({ tags: ["wor"] })).toEqual([]);
	expect(kept({ colors: ["1"], tags: ["work"] })).toEqual([]);
});
it("keeps what is linked to the chosen cards", () => expect(kept({ around: ["b"] })).toEqual(["a", "b", "d", "g", "h"]));
it("finds tags, not headings, numbers, code or addresses", () => {
	expect(tagsInText("# Title\n#one (x) #שתיים/ב #123 `#no` a#b https://x.y/#z")).toEqual(["one", "שתיים/ב"]);
});
