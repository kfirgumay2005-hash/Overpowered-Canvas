import { describe, expect, it } from "vitest";
import { folderBoard, linkBoard, slideFree, type LinkBoardOptions } from "./logic";

const links: Record<string, string[]> = { "me.md": ["a.md", "b.md", "a.md"], "a.md": ["c.md", "me.md"], "x.md": ["me.md"], "b.md": [] };
const source = { out: (p: string) => links[p] ?? [], in: (p: string) => Object.keys(links).filter((k) => links[k]!.includes(p)) };
let n = 0;
const opts: LinkBoardOptions = { depth: 1, incoming: true, outgoing: true, max: 50, card: { width: 200, height: 100 }, rtl: false, newId: () => `i${n++}` };
const at = (b: ReturnType<typeof linkBoard>) => Object.fromEntries(b.nodes.map((c) => [c.file, Math.sign(c.x)]));

describe("linkBoard", () => {
	it("puts links on one side and backlinks on the other, each note once", () => {
		const b = linkBoard("me.md", source, opts);
		expect(at(b)).toEqual({ "me.md": 0, "a.md": 1, "b.md": 1, "x.md": -1 });
		// me→a, me→b, a→me, x→me
		expect(b.edges).toHaveLength(4);
	});
	it("mirrors for right-to-left, follows further and stops at the limit", () => {
		expect(at(linkBoard("me.md", source, { ...opts, rtl: true }))["a.md"]).toBe(-1);
		expect(linkBoard("me.md", source, { ...opts, depth: 2 }).nodes.map((c) => c.file)).toContain("c.md");
		expect(linkBoard("me.md", source, { ...opts, max: 2 }).nodes).toHaveLength(2);
	});
});

it("draws folders as groups around their files", () => {
	const file = (name: string) => ({ name, path: name });
	const b = folderBoard({ name: "root", children: [file("1"), file("2"), file("3"), { name: "sub", children: [file("4")] }] }, { card: opts.card, columns: 2, max: 10, rtl: false, newId: opts.newId });
	const [root, sub] = b.nodes.filter((c) => c.type === "group");
	expect([root!.label, sub!.label]).toEqual(["root", "sub"]);
	const inside = (o: typeof root, c: typeof root) => c!.x >= o!.x && c!.y >= o!.y && c!.x + c!.width <= o!.x + o!.width && c!.y + c!.height <= o!.y + o!.height;
	expect(b.nodes.every((c) => inside(root, c))).toBe(true);
	expect(b.nodes.filter((c) => c.type === "file" && inside(sub, c)).map((c) => c.file)).toEqual(["4"]);
});

it("never puts a new card on one that is there", () => {
	const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 });
	expect(slideFree([box(0, 0), box(50, 10), box(300, 0)], [box(0, 20)], 10).map((b) => b.y)).toEqual([80, 140, 0]);
});
