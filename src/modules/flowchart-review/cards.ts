/**
 * Flashcards on a canvas (pure, unit-tested). In a group with the flashcards name (or on a canvas
 * with the flashcards tag) a card is a question when:
 * - its text has a line of three dashes or a lone `?`: the question above, the answer below;
 * - or an edge leads from it to other text cards: they are its answer.
 * The reviews use the same schedule and the same note as the flowcharts.
 */
import type { CanvasFileData, CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type OpcNode } from "../../data/schema";
import { canvasTags, hashText } from "./find";

export interface Flashcard {
	/** `<canvas path>::card:<node id>` (see store.ts: entries follow a renamed canvas). */
	key: string;
	path: string;
	nodeId: string;
	front: string;
	back: string;
	/** Changes with the question or the answer: the card starts over. */
	hash: string;
}

const SEPARATOR = /^\s*(?:-{3,}|\?)\s*$/;

/** Question and answer of one text; null when nothing separates them. */
export function splitCard(text: string): { front: string; back: string } | null {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const at = lines.findIndex((l, i) => i > 0 && SEPARATOR.test(l));
	if (at < 0) return null;
	const front = lines.slice(0, at).join("\n").trim();
	const back = lines.slice(at + 1).join("\n").trim();
	return front && back ? { front, back } : null;
}

const clean = (s: string) => s.trim().replace(/^#/, "").toLowerCase();

export function findFlashcards(path: string, data: CanvasFileData, opts: { groupName: string; tag: string }): Flashcard[] {
	const nodes = data.nodes ?? [];
	const isText = (n: CanvasNodeData) => n.type === "text" && !!n.text?.trim() && !["ink", "line", "guide"].includes((n[SCHEMA_KEY] as OpcNode | undefined)?.kind ?? "");
	const groups = nodes.filter((n) => n.type === "group" && clean(n.label ?? "") === clean(opts.groupName));
	const whole = canvasTags(data).includes(clean(opts.tag));
	const within = (n: CanvasNodeData) =>
		groups.some((g) => {
			const x = n.x + n.width / 2;
			const y = n.y + n.height / 2;
			return x >= g.x && x <= g.x + g.width && y >= g.y && y <= g.y + g.height;
		});
	const cards = nodes.filter((n) => isText(n) && (whole || within(n)));
	const byId = new Map(cards.map((n) => [n.id, n]));
	const out: Flashcard[] = [];
	for (const n of [...cards].sort((a, b) => a.y - b.y || a.x - b.x)) {
		let qa = splitCard(n.text!);
		if (!qa) {
			const answers = (data.edges ?? []).filter((e) => e.fromNode === n.id && e.toNode !== n.id && byId.has(e.toNode)).map((e) => byId.get(e.toNode)!);
			if (answers.length) qa = { front: n.text!.trim(), back: answers.sort((a, b) => a.y - b.y || a.x - b.x).map((a) => (splitCard(a.text!)?.front ?? a.text!).trim()).join("\n\n") };
		}
		if (qa) out.push({ key: `${path}::card:${n.id}`, path, nodeId: n.id, ...qa, hash: hashText(`${qa.front}\u0000${qa.back}`) });
	}
	return out;
}
