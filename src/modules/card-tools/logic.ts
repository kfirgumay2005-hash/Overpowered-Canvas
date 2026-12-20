// Pure helpers for splitting, merging and turning cards into notes (unit-tested).

export type SplitMode = "headings" | "list" | "paragraphs";

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})\s+\S/;
const BULLET = /^([ \t]*)(?:[-+*]|\d{1,9}[.)])[ \t]+/;

/** Marks the lines inside fenced code: they are never a heading, a list item or a gap. */
function codeLines(lines: string[]): boolean[] {
	let fence: string | null = null;
	return lines.map((line) => {
		const m = FENCE.exec(line);
		if (fence) {
			if (m && m[1]!.startsWith(fence)) fence = null;
			return true;
		}
		if (m) fence = m[1]!;
		return !!m;
	});
}

const width = (indent: string) => indent.replace(/\t/g, "    ").length;
const join = (lines: string[]) => lines.join("\n").replace(/^(?:[ \t]*\n)+|\s+$/g, "");

/** Parts of a text, cut where `starts` says a new part begins. Text before the first cut is a part too. */
function cut(lines: string[], starts: boolean[]): string[] {
	const parts: string[][] = [[]];
	lines.forEach((line, i) => {
		if (starts[i] && parts[parts.length - 1]!.length) parts.push([]);
		parts[parts.length - 1]!.push(line);
	});
	return parts.map(join).filter((p) => p.trim());
}

/** Splits a card's text. One part (or none) means there is nothing to split that way. */
export function splitText(text: string, mode: SplitMode): string[] {
	const lines = text.replace(/\r\n/g, "\n").split("\n");
	const code = codeLines(lines);
	if (mode === "headings") {
		const levels = lines.map((l, i) => (code[i] ? 0 : (HEADING.exec(l)?.[1]?.length ?? 0)));
		// The highest level that appears more than once; a single title above it stays with its text.
		const used = [1, 2, 3, 4, 5, 6].filter((n) => levels.includes(n));
		const level = used.find((n) => levels.filter((l) => l === n).length > 1) ?? used[0] ?? 0;
		return cut(lines, levels.map((l) => l > 0 && l <= level));
	}
	if (mode === "list") {
		const indents = lines.map((l, i) => (code[i] ? -1 : BULLET.test(l) ? width(BULLET.exec(l)![1]!) : -1));
		if (indents.every((n) => n < 0)) return cut(lines, []);
		const top = Math.min(...indents.filter((n) => n >= 0));
		// A plain line after the list (not indented) is a part of its own.
		const plain = lines.map((l, i) => !code[i] && l.trim() !== "" && indents[i] === -1 && !/^\s/.test(l) && i > 0 && lines[i - 1]!.trim() === "");
		return cut(lines, indents.map((n, i) => (n >= 0 && n <= top) || plain[i]!)).map(unbullet);
	}
	const starts = lines.map((l, i) => !code[i] && l.trim() !== "" && i > 0 && lines[i - 1]!.trim() === "");
	return cut(lines, starts);
}

/** A list item as a card: without its bullet, and what hangs under it moved out by as much. A task keeps its checkbox. */
function unbullet(part: string): string {
	const lines = part.split("\n");
	const m = BULLET.exec(lines[0]!);
	if (!m || /^\s*(?:[-+*]|\d{1,9}[.)])[ \t]+\[.\][ \t]/.test(lines[0]!)) return part;
	const rest = lines.slice(1);
	const indents = rest.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0]);
	const shared = indents.length ? indents.reduce((a, b) => (a.length <= b.length ? a : b)) : "";
	return [lines[0]!.slice(m[0].length), ...rest.map((l) => (shared && l.startsWith(shared) ? l.slice(shared.length) : l))].join("\n");
}

/** The way that fits a text best: headings, then list items, then paragraphs; null when it is one piece. */
export function bestSplit(text: string): SplitMode | null {
	return (["headings", "list", "paragraphs"] as const).find((m) => splitText(text, m).length > 1) ?? null;
}

/** Texts joined into one, each a paragraph of its own. */
export function mergeTexts(texts: readonly string[]): string {
	return texts.map((t) => t.replace(/\s+$/, "")).filter((t) => t.trim()).join("\n\n");
}

/** Reading order: rows top to bottom (cards whose middles are close share a row), then by direction. */
export function inReadingOrder<T extends { x: number; y: number; width: number; height: number }>(cards: readonly T[], rtl: boolean): T[] {
	const byTop = [...cards].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
	const rows: T[][] = [];
	for (const c of byTop) {
		const row = rows[rows.length - 1];
		const first = row?.[0];
		if (first && Math.abs(c.y + c.height / 2 - (first.y + first.height / 2)) <= Math.min(c.height, first.height) / 2) row!.push(c);
		else rows.push([c]);
	}
	return rows.flatMap((r) => r.sort((a, b) => (rtl ? b.x + b.width - (a.x + a.width) : a.x - b.x)));
}

/** A file name from a card's first line of text ("" when it has none). */
export function noteName(text: string): string {
	const line = text.split("\n").find((l) => l.replace(/^[\s#>*+-]+/, "").trim()) ?? "";
	return line
		.replace(/<[^>]*>/g, "")
		.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^[\s#>]+|^\s*(?:[-+*]|\d{1,9}[.)])\s+(?:\[.\]\s+)?/g, "")
		.replace(/[*_`~=]{1,3}/g, "")
		.replace(/[\\/:*?"<>|#^[\]]/g, " ")
		.replace(/\s+/g, " ")
		.replace(/^\.+|\.+$/g, "")
		.trim()
		.slice(0, 80)
		.trim();
}
