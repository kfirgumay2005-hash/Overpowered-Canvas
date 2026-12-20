import ELK from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import type { CanvasEdgeData, CanvasNodeData } from "../../data/json-canvas";
import type { ElkLike } from "../auto-layout/layout";
import { chartToCanvas } from "./build";
import { parseMermaid, toMermaid } from "./logic";

const card = (id: string, text: string, x: number, y: number, extra: object = {}): CanvasNodeData => ({ id, type: "text", text, x, y, width: 100, height: 60, ...extra });
const edge = (fromNode: string, toNode: string, extra: object = {}): CanvasEdgeData => ({ id: `${fromNode}${toNode}`, fromNode, toNode, ...extra });

describe("parseMermaid", () => {
	it("reads shapes, chains, lists, labels and link types", () => {
		const c = parseMermaid('```mermaid\nflowchart LR\n  A([Start]) --> B{"Is it (ok)?"}\n  B -->|yes| C & D\n  B -- no --> E[(Data)]; E -.-> A\n  C <--> D --- E\n  classDef x fill:#f00\n  %% note\n```')!;
		expect(c.direction).toBe("right");
		expect(c.nodes.map((n) => [n.id, n.text, n.shape])).toEqual([["A", "Start", "terminal"], ["B", "Is it (ok)?", "decision"], ["C", "C", undefined], ["D", "D", undefined], ["E", "Data", "database"]]);
		expect(c.edges.map((e) => `${e.from}${e.to}${e.label ?? ""}`)).toEqual(["AB", "BCyes", "BDyes", "BEno", "EA", "CD", "DE"]);
		expect(c.edges[4]!.dotted).toBe(true);
		expect(c.edges[5]).toMatchObject({ arrowFrom: true, arrowTo: true });
		expect(c.edges[6]!.arrowTo).toBe(false);
	});
	it("reads nested subgraphs", () => {
		const c = parseMermaid("graph TD\nsubgraph one [First]\nA-->B\nsubgraph two\nC\nend\nend\nB-->C")!;
		expect(c.groups).toEqual([{ id: "one", label: "First" }, { id: "two", label: "two", parent: "one" }]);
		expect(c.nodes.map((n) => n.group)).toEqual(["one", "one", "two"]);
	});
	it("refuses other diagrams and plain text", () => {
		expect(parseMermaid("sequenceDiagram\nA->>B: hi")).toBeNull();
		expect(parseMermaid("hello")).toBeNull();
		expect(parseMermaid("")).toBeNull();
	});
});

describe("toMermaid", () => {
	it("survives the way there and back", () => {
		const nodes = [
			{ id: "g", type: "group", label: "Box", x: -20, y: -20, width: 200, height: 300 } as CanvasNodeData,
			card("a", 'Say "hi" & <go>; #1', 0, 0, { "x-opc": { shape: "terminal" } }),
			card("b", "Two\nlines", 0, 150),
			card("c", "כן", 400, 150),
		];
		const text = toMermaid(nodes, [edge("a", "b", { label: "then" }), edge("b", "c", { "x-opc": { path: "dotted" }, toEnd: "none" }), edge("c", "a", { fromEnd: "arrow", toEnd: "none" })]);
		const back = parseMermaid(text)!;
		expect(back.nodes.map((n) => n.text)).toEqual(["כן", 'Say "hi" & ; #1', "Two\nlines"]);
		expect(back.nodes[1]!.shape).toBe("terminal");
		expect(back.groups.map((g) => g.label)).toEqual(["Box"]);
		expect(back.edges).toHaveLength(3);
		expect(back.edges[0]).toMatchObject({ label: "then", arrowTo: true });
		expect(back.edges[1]).toMatchObject({ dotted: true, arrowTo: false });
		// An arrow at the start only: the same edge, read from its other end.
		expect(back.edges[2]).toMatchObject({ from: "n1", to: "n3", arrowTo: true });
	});
	it("is empty without cards", () => expect(toMermaid([], [])).toBe(""));
});

it("lays a chart out without overlaps, cards inside their groups", async () => {
	let n = 0;
	const chart = parseMermaid("flowchart TD\nsubgraph G\nA-->B\nend\nB-->C{ask}\nC-.->D\nC-->A")!;
	const { nodes, edges } = await chartToCanvas(new ELK() as unknown as ElkLike, chart, () => `i${n++}`);
	expect(nodes[0]!.type).toBe("group");
	expect(edges).toHaveLength(4);
	const cards = nodes.filter((c) => c.type === "text");
	for (const a of cards) for (const b of cards) if (a !== b) expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false);
	const g = nodes[0]!;
	const inG = cards.filter((c) => c.x >= g.x && c.y >= g.y && c.x + c.width <= g.x + g.width && c.y + c.height <= g.y + g.height);
	expect(inG.map((c) => c.text).sort()).toEqual(["A", "B"]);
	const ids = new Set(nodes.map((c) => c.id));
	for (const e of edges) expect(ids.has(e.fromNode) && ids.has(e.toNode)).toBe(true);
});
