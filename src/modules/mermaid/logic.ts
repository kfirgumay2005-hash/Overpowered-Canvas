/**
 * Canvas cards and edges ⇄ Mermaid flowchart text (pure, unit-tested). Reads the flowchart
 * syntax people paste: directions, node shapes, chains, `&` lists, edge labels, dotted and thick
 * links, subgraphs, comments. Other diagram types are refused.
 */
import type { CanvasEdgeData, CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type FlowchartShape, type OpcEdge, type OpcNode } from "../../data/schema";

export type MermaidDirection = "down" | "up" | "right" | "left";

export interface MermaidNode {
	id: string;
	text: string;
	shape?: FlowchartShape;
	group?: string;
}
export interface MermaidEdge {
	from: string;
	to: string;
	label?: string;
	dotted?: boolean;
	arrowTo: boolean;
	arrowFrom: boolean;
}
export interface MermaidGroup {
	id: string;
	label: string;
	/** The subgraph it is in. */
	parent?: string;
}
export interface MermaidChart {
	direction: MermaidDirection;
	nodes: MermaidNode[];
	edges: MermaidEdge[];
	groups: MermaidGroup[];
}

// ---------- canvas → Mermaid ----------

/** Opening and closing marks of each shape (others are drawn as rectangles). */
const MARKS: Partial<Record<string, [string, string]>> = {
	terminal: ["([", "])"],
	pill: ["([", "])"],
	process: ["[", "]"],
	rectangle: ["[", "]"],
	"rounded-rectangle": ["(", ")"],
	decision: ["{", "}"],
	diamond: ["{", "}"],
	"input-output": ["[/", "/]"],
	parallelogram: ["[/", "/]"],
	trapezoid: ["[/", "\\]"],
	"on-page-reference": ["((", "))"],
	ellipse: ["((", "))"],
	"predefined-process": ["[[", "]]"],
	database: ["[(", ")]"],
	cylinder: ["[(", ")]"],
	hexagon: ["{{", "}}"],
};

const extraOf = <T>(item: { [k: string]: unknown }): T => (item[SCHEMA_KEY] ?? {}) as T;
const basename = (path: string) => path.split("/").pop()!.replace(/\.[^.]+$/, "");

/** Text inside quotes: Mermaid has no escapes there, only character codes. */
const quote = (text: string) =>
	`"${text
		.replace(/<[^>]*>/g, "")
		.replace(/^#+\s+/gm, "")
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/\*\*|__|==|~~/g, "")
		.trim()
		.replace(/&/g, "#amp;")
		.replace(/"/g, "#quot;")
		.replace(/</g, "#lt;")
		.replace(/>/g, "#gt;")
		.replace(/\n+/g, "<br>")}"`;

/** Which way most edges run, so the diagram reads like the board. */
export function mainDirection(nodes: CanvasNodeData[], edges: CanvasEdgeData[]): MermaidDirection {
	const at = new Map(nodes.map((n) => [n.id, n]));
	let dx = 0;
	let dy = 0;
	for (const e of edges) {
		const a = at.get(e.fromNode);
		const b = at.get(e.toNode);
		if (!a || !b) continue;
		const x = b.x + b.width / 2 - a.x - a.width / 2;
		const y = b.y + b.height / 2 - a.y - a.height / 2;
		if (Math.abs(x) > Math.abs(y)) dx += Math.sign(x);
		else dy += Math.sign(y);
	}
	return Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down";
}

const CODE: Record<MermaidDirection, string> = { down: "TD", up: "BT", right: "LR", left: "RL" };

export function toMermaid(allNodes: CanvasNodeData[], allEdges: CanvasEdgeData[]): string {
	const drawing = (n: CanvasNodeData) => ["ink", "line", "guide"].includes(extraOf<OpcNode>(n).kind ?? "");
	const groups = allNodes.filter((n) => n.type === "group");
	const cards = allNodes.filter((n) => n.type !== "group" && !drawing(n));
	if (!cards.length) return "";
	const names = new Map<string, string>();
	cards.forEach((n, i) => names.set(n.id, `n${i + 1}`));
	groups.forEach((n, i) => names.set(n.id, `g${i + 1}`));
	const edges = allEdges.filter((e) => names.has(e.fromNode) && names.has(e.toNode));
	// The smallest group around a card (or around another group) holds it.
	const inside = (outer: CanvasNodeData, n: CanvasNodeData) => outer !== n && n.x >= outer.x && n.y >= outer.y && n.x + n.width <= outer.x + outer.width && n.y + n.height <= outer.y + outer.height && outer.width * outer.height > n.width * n.height;
	const parent = (n: CanvasNodeData) => groups.filter((g) => inside(g, n)).sort((a, b) => a.width * a.height - b.width * b.height)[0]?.id;
	const homes = new Map([...cards, ...groups].map((n) => [n.id, parent(n)]));
	const textOf = (n: CanvasNodeData) => (n.type === "file" ? basename(n.file ?? "") : n.type === "link" ? (n.url ?? "") : (n.text ?? "")) || " ";
	const out = [`flowchart ${CODE[mainDirection(cards, edges)]}`];
	const write = (home: string | undefined, depth: number) => {
		const pad = "    ".repeat(depth);
		for (const n of cards) {
			if (homes.get(n.id) !== home) continue;
			const [open, close] = MARKS[extraOf<OpcNode>(n).shape ?? ""] ?? ["[", "]"];
			out.push(`${pad}${names.get(n.id)}${open}${quote(textOf(n))}${close}`);
		}
		for (const g of groups) {
			if (homes.get(g.id) !== home) continue;
			out.push(`${pad}subgraph ${names.get(g.id)}[${quote(g.label || " ")}]`);
			write(g.id, depth + 1);
			out.push(`${pad}end`);
		}
	};
	write(undefined, 1);
	for (const e of edges) {
		const path = extraOf<OpcEdge>(e).path;
		const dotted = path && path !== "solid";
		const to = (e.toEnd ?? "arrow") === "arrow";
		const both = e.fromEnd === "arrow";
		const a = names.get(e.fromNode);
		const b = names.get(e.toNode);
		const line = dotted ? (to ? "-.->" : "-.-") : to ? "-->" : "---";
		const label = e.label ? `|${quote(e.label)}|` : "";
		// An arrow only at the start is the same edge read the other way.
		if (both && !to) out.push(`    ${b} ${dotted ? "-.->" : "-->"}${label} ${a}`);
		else out.push(`    ${a} ${both ? "<" : ""}${line}${label} ${b}`);
	}
	return out.join("\n");
}

// ---------- Mermaid → chart ----------

/** Longest opening marks first. */
const SHAPES: [open: string, close: string[], shape?: FlowchartShape][] = [
	["(((", [")))"], "on-page-reference"],
	["([", ["])"], "terminal"],
	["[[", ["]]"], "predefined-process"],
	["[(", [")]"], "database"],
	["((", ["))"], "on-page-reference"],
	["{{", ["}}"], "process"],
	["[/", ["/]", "\\]"], "input-output"],
	["[\\", ["\\]", "/]"], "input-output"],
	["(", [")"], "process"],
	["[", ["]"], "process"],
	["{", ["}"], "decision"],
	[">", ["]"], "process"],
];

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ", "35": "#" };
const clean = (raw: string) =>
	raw
		.trim()
		.replace(/^"([\s\S]*)"$/, "$1")
		.replace(/^`([\s\S]*)`$/, "$1")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/\\n/g, "\n")
		.replace(/[#&](\w+);/g, (m, name: string) => ENTITIES[name] ?? (/^\d+$/.test(name) ? String.fromCodePoint(Number(name)) : m))
		.trim();

interface Reader {
	s: string;
	i: number;
}
const skip = (r: Reader) => {
	while (r.i < r.s.length && /\s/.test(r.s[r.i]!)) r.i++;
};

/** Reads up to the closing mark, jumping over quoted text. */
function until(r: Reader, closes: string[]): string | null {
	const start = r.i;
	let quoted = false;
	for (; r.i < r.s.length; r.i++) {
		if (r.s[r.i] === '"') quoted = !quoted;
		if (quoted) continue;
		const close = closes.find((c) => r.s.startsWith(c, r.i));
		if (!close) continue;
		const text = r.s.slice(start, r.i);
		r.i += close.length;
		return text;
	}
	return null;
}

const LINK = /^\s*(<|[xo](?=[-=.]))?(-{2,}|-\.+-|={2,}|-\.|~{3,})(>|[xo](?!\w))?/;

interface Link {
	label?: string;
	dotted: boolean;
	arrowTo: boolean;
	arrowFrom: boolean;
}

function readLink(r: Reader): Link | null {
	const m = LINK.exec(r.s.slice(r.i));
	if (!m) return null;
	r.i += m[0].length;
	const body = m[2]!;
	const link: Link = { dotted: body.startsWith("-."), arrowTo: !!m[3], arrowFrom: !!m[1] };
	const rest = r.s.slice(r.i);
	// "A -->|text| B"
	const pipe = /^\s*\|([^|]*)\|/.exec(rest);
	if (pipe) {
		r.i += pipe[0].length;
		link.label = clean(pipe[1]!);
		return link;
	}
	if (m[3] || body.startsWith("~") || /^-\.+-$/.test(body) || body.length > 2) return link;
	// "A -- text --> B", "A -. text .-> B", "A == text ==> B"
	const end = body === "-." ? /^([\s\S]+?)\.+-([>xo])?/.exec(rest) : body.startsWith("=") ? /^([\s\S]+?)={2,}([>xo])?/.exec(rest) : /^([\s\S]+?)-{2,}([>xo])?/.exec(rest);
	if (end?.[1]?.trim()) {
		r.i += end[0].length;
		link.label = clean(end[1]);
		link.arrowTo = !!end[2];
	}
	return link;
}

/** Cuts the text into statements at line ends and semicolons outside quotes. */
function statements(source: string): string[] {
	const out: string[] = [];
	let now = "";
	let quoted = false;
	for (const c of source) {
		if (c === '"') quoted = !quoted;
		if (!quoted && c === "\n") {
			out.push(now);
			now = "";
		} else if (!quoted && c === ";" && !/[#&]\w+$/.test(now)) {
			out.push(now);
			now = "";
		} else now += c;
	}
	out.push(now);
	return out.map((s) => s.trim()).filter(Boolean);
}

const SKIP = /^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr)\b/;

/** The chart in a Mermaid flowchart text (a ```mermaid fence around it is fine); null when it is not one. */
export function parseMermaid(source: string): MermaidChart | null {
	const body = (/```\s*mermaid[^\n]*\n([\s\S]*?)```/.exec(source)?.[1] ?? source).replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "").replace(/^\s*%%.*$/gm, "");
	const lines = statements(body);
	const head = /^(?:flowchart(?:-elk)?|graph)\b\s*(TB|TD|BT|LR|RL)?\s*(.*)$/.exec(lines.shift() ?? "");
	if (!head) return null;
	if (head[2]) lines.unshift(head[2]);
	const direction: MermaidDirection = head[1] === "LR" ? "right" : head[1] === "RL" ? "left" : head[1] === "BT" ? "up" : "down";
	const nodes = new Map<string, MermaidNode>();
	const groups: MermaidGroup[] = [];
	const edges: MermaidEdge[] = [];
	const open: string[] = [];

	const readNode = (r: Reader): string | null => {
		skip(r);
		const m = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_.]|-(?![-.]))*/u.exec(r.s.slice(r.i));
		if (!m) return null;
		const id = m[0];
		r.i += id.length;
		let text: string | null = null;
		let shape: FlowchartShape | undefined;
		for (const [mark, closes, s] of SHAPES) {
			if (!r.s.startsWith(mark, r.i)) continue;
			const back = r.i;
			r.i += mark.length;
			text = until(r, closes);
			if (text !== null) {
				shape = s;
				break;
			}
			r.i = back;
		}
		const cls = /^:::[\w-]+/.exec(r.s.slice(r.i));
		if (cls) r.i += cls[0].length;
		if (!groups.some((g) => g.id === id)) {
			const known = nodes.get(id);
			const node: MermaidNode = known ?? { id, text: id };
			if (text !== null) {
				node.text = clean(text);
				if (shape) node.shape = shape;
			}
			if (open.length && !node.group) node.group = open[open.length - 1]!;
			nodes.set(id, node);
		}
		return id;
	};
	const readList = (r: Reader): string[] => {
		const out: string[] = [];
		for (;;) {
			const id = readNode(r);
			if (id === null) return out;
			out.push(id);
			skip(r);
			if (r.s[r.i] !== "&") return out;
			r.i++;
		}
	};

	for (const line of lines) {
		if (SKIP.test(line)) continue;
		if (/^end$/.test(line)) {
			open.pop();
			continue;
		}
		const sub = /^subgraph\s+(.+)$/.exec(line);
		if (sub) {
			const named = /^([\w-]+)\s*\[([\s\S]*)\]$/.exec(sub[1]!);
			const label = clean(named ? named[2]! : sub[1]!);
			const id = named ? named[1]! : label;
			const parent = open[open.length - 1];
			groups.push({ id, label, ...(parent ? { parent } : {}) });
			nodes.delete(id);
			open.push(id);
			continue;
		}
		const r: Reader = { s: line, i: 0 };
		let from = readList(r);
		while (from.length) {
			const link = readLink(r);
			if (!link) break;
			const to = readList(r);
			for (const a of from) for (const b of to) edges.push({ from: a, to: b, arrowTo: link.arrowTo, arrowFrom: link.arrowFrom, ...(link.label ? { label: link.label } : {}), ...(link.dotted ? { dotted: true } : {}) });
			from = to;
		}
	}
	if (!nodes.size) return null;
	// Edges to a whole subgraph have no card to end on.
	return { direction, nodes: [...nodes.values()], edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)), groups };
}
