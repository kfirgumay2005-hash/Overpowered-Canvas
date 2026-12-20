/** Places the cards of a Mermaid chart: each subgraph is laid out on its own, then stands as one block in the level above. */
import type { CanvasEdgeData, CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type OpcEdge } from "../../data/schema";
import { computeLayout, type ElkLike } from "../auto-layout/layout";
import type { MermaidChart } from "./logic";

const PAD = 40;

/** A card wide enough for its text (shapes such as a decision lose room to their slanted sides). */
function sizeOf(text: string, shape?: string): { width: number; height: number } {
	const lines = text.split("\n");
	const longest = Math.max(...lines.map((l) => l.length), 1);
	const width = Math.min(320, Math.max(140, longest * 9 + 50));
	const rows = lines.reduce((n, l) => n + Math.max(1, Math.ceil((l.length * 9) / (width - 40))), 0);
	const height = Math.max(60, rows * 26 + 34);
	if (shape === "decision") return { width: Math.round(width * 1.5), height: Math.round(height * 1.6) };
	if (shape === "on-page-reference") return { width: Math.max(width, 110), height: Math.max(width, 110) };
	return { width, height };
}

export async function chartToCanvas(elk: ElkLike, chart: MermaidChart, newId: () => string): Promise<{ nodes: CanvasNodeData[]; edges: CanvasEdgeData[] }> {
	const { direction } = chart;
	const ids = new Map<string, string>();
	const cards = new Map<string, CanvasNodeData>();
	for (const n of chart.nodes) {
		const id = newId();
		ids.set(n.id, id);
		cards.set(n.id, { id, type: "text", text: n.text, x: 0, y: 0, ...sizeOf(n.text, n.shape), ...(n.shape && n.shape !== "process" ? { [SCHEMA_KEY]: { shape: n.shape } } : {}) });
	}
	const frames = new Map<string, CanvasNodeData>();
	const parentOf = new Map(chart.groups.map((g) => [g.id, g.parent]));
	/** The item of `level` that holds a card: the card itself, or the subgraph around it. */
	const holder = (node: string, level: string | undefined): string | null => {
		const home = chart.nodes.find((n) => n.id === node)?.group;
		if (home === level) return `n:${node}`;
		for (let g = home; g !== undefined; g = parentOf.get(g)) if (parentOf.get(g) === level) return `g:${g}`;
		return null;
	};
	/** Lays out one level around (0, 0); returns everything on it, moved together later. */
	const level = async (home: string | undefined): Promise<CanvasNodeData[]> => {
		const items = new Map<string, { box: { x: number; y: number; width: number; height: number }; all: CanvasNodeData[] }>();
		for (const n of chart.nodes) if (n.group === home) items.set(`n:${n.id}`, { box: cards.get(n.id)!, all: [cards.get(n.id)!] });
		for (const g of chart.groups) {
			if (g.parent !== home) continue;
			const inner = await level(g.id);
			if (!inner.length) continue;
			const minX = Math.min(...inner.map((n) => n.x));
			const minY = Math.min(...inner.map((n) => n.y));
			const frame: CanvasNodeData = {
				id: newId(),
				type: "group",
				label: g.label,
				x: minX - PAD,
				y: minY - PAD,
				width: Math.max(...inner.map((n) => n.x + n.width)) - minX + PAD * 2,
				height: Math.max(...inner.map((n) => n.y + n.height)) - minY + PAD * 2,
			};
			frames.set(g.id, frame);
			items.set(`g:${g.id}`, { box: frame, all: [frame, ...inner] });
		}
		const nodes = [...items].map(([id, i]) => ({ id, x: 0, y: 0, width: i.box.width, height: i.box.height }));
		const edges = chart.edges
			.map((e) => ({ from: holder(e.from, home), to: holder(e.to, home) }))
			.filter((e): e is { from: string; to: string } => !!e.from && !!e.to && e.from !== e.to);
		const pos = await computeLayout(elk, nodes, edges, { algorithm: "layered", direction, spacing: 50, levelSpacing: 90 });
		for (const [id, { box, all }] of items) {
			const p = pos.get(id);
			if (!p) continue;
			const dx = p.x - box.x;
			const dy = p.y - box.y;
			for (const n of all) {
				n.x = Math.round(n.x + dx);
				n.y = Math.round(n.y + dy);
			}
		}
		return [...items.values()].flatMap((i) => i.all);
	};
	const nodes = await level(undefined);
	const SIDES = { down: ["bottom", "top"], up: ["top", "bottom"], right: ["right", "left"], left: ["left", "right"] } as const;
	const [out, into] = SIDES[direction];
	const edges = chart.edges.map((e): CanvasEdgeData => {
		const extra: OpcEdge = e.dotted ? { path: "dotted" } : {};
		return {
			id: newId(),
			fromNode: ids.get(e.from)!,
			fromSide: out,
			toNode: ids.get(e.to)!,
			toSide: into,
			fromEnd: e.arrowFrom ? "arrow" : "none",
			toEnd: e.arrowTo ? "arrow" : "none",
			...(e.label ? { label: e.label } : {}),
			...(e.dotted ? { [SCHEMA_KEY]: extra } : {}),
		};
	});
	// Groups first: they lie under the cards.
	return { nodes: nodes.sort((a, b) => Number(b.type === "group") - Number(a.type === "group")), edges };
}
