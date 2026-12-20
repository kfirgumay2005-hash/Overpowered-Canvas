// Pure search helpers for in-canvas search (unit-tested).

export interface Searchable {
	id: string;
	kind: "node" | "edge";
	/** Text to search: card text, file name (+ note content), group label, url, edge label. */
	text: string;
	/** Reading order for results: top-to-bottom, then by direction. */
	x: number;
	y: number;
}

/** Lower-case, Unicode-normalized, combining marks removed (accents, Hebrew niqqud). */
export function normalize(s: string): string {
	return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Longer texts (whole PDFs) are only searched for the exact words: a near match there means little. */
const FUZZY_MAX_TEXT = 20_000;

/** `term` is the start of `word`, give or take `allowed` typed-wrong, missing, extra or swapped letters. */
export function nearly(term: string, word: string, allowed: number): boolean {
	if (word.length < term.length - allowed) return false;
	let prev2: number[] = [];
	let prev = Array.from({ length: term.length + 1 }, (_, i) => i);
	const end = Math.min(word.length, term.length + allowed);
	// A row per letter of the word; the last column is the cost of the whole term against that prefix.
	for (let j = 1; j <= end; j++) {
		const row = [j];
		for (let i = 1; i <= term.length; i++) {
			const same = term[i - 1] === word[j - 1];
			let cost = Math.min(prev[i]! + 1, row[i - 1]! + 1, prev[i - 1]! + (same ? 0 : 1));
			if (i > 1 && j > 1 && term[i - 1] === word[j - 2] && term[i - 2] === word[j - 1]) cost = Math.min(cost, prev2[i - 2]! + 1);
			row.push(cost);
		}
		if (row[term.length]! <= allowed) return true;
		prev2 = prev;
		prev = row;
	}
	return false;
}

/** One slip in a word of four letters or more, two from eight; shorter words must be right. */
function fuzzy(text: string, terms: readonly string[]): boolean {
	if (text.length > FUZZY_MAX_TEXT) return false;
	const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
	return terms.every((t) => text.includes(t) || (t.length >= 4 && words.some((w) => nearly(t, w, t.length >= 8 ? 2 : 1))));
}

/**
 * Every whitespace-separated term must occur; when nothing has them all, words typed almost right
 * count too. Results in reading order (RTL-aware).
 */
export function search(items: Searchable[], query: string, rtl = false): Searchable[] {
	const terms = normalize(query).split(/\s+/).filter(Boolean);
	if (terms.length === 0) return [];
	const texts = items.map((item) => normalize(item.text));
	let hits = items.filter((_, i) => terms.every((t) => texts[i]!.includes(t)));
	if (hits.length === 0) hits = items.filter((_, i) => fuzzy(texts[i]!, terms));
	// Group by rows of ~40px so cards on the same line read in the right direction.
	return hits.sort((a, b) => Math.round(a.y / 40) - Math.round(b.y / 40) || (rtl ? b.x - a.x : a.x - b.x));
}
