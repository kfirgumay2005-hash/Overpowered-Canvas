// Pure helpers for auto edges (unit-tested).

/** "[[Note|alias]]", "[[Note#Heading]]" or a plain "Note" → the link path. */
export function linkPath(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const m = /\[\[([^\]|#^]+)/.exec(value);
	const path = (m?.[1] ?? value).trim();
	return path ? path : null;
}

/** Wanted auto edges as "fromId->toId" → [from, to]. Pure apart from the resolver passed in. */
export function desiredAutoEdges(
	fileNodes: { id: string; path: string; property: unknown }[],
	resolve: (link: string, sourcePath: string) => string | null,
): Map<string, [string, string]> {
	const byPath = new Map<string, string[]>();
	for (const n of fileNodes) byPath.set(n.path, [...(byPath.get(n.path) ?? []), n.id]);
	const out = new Map<string, [string, string]>();
	for (const n of fileNodes) {
		const values = Array.isArray(n.property) ? n.property : n.property == null ? [] : [n.property];
		for (const v of values) {
			const link = linkPath(v);
			const dest = link ? resolve(link, n.path) : null;
			if (!dest) continue;
			for (const target of byPath.get(dest) ?? []) if (target !== n.id) out.set(`${n.id}->${target}`, [n.id, target]);
		}
	}
	return out;
}

/** An edge between two note cards, as the write-back sees it. */
export interface NoteEdge {
	id: string;
	/** Paths of the notes at its ends. */
	from: string;
	to: string;
	label: string;
	fromNode: string;
	toNode: string;
}

export interface PropertyChange {
	/** The note to change. */
	path: string;
	property: string;
	/** The note linked to. */
	target: string;
	add: boolean;
}

/**
 * What drawing, deleting and renaming edges means for the notes' properties. An edge whose cards
 * are gone too was not taken back by hand: its link stays.
 */
export function edgeChanges(before: readonly NoteEdge[], now: readonly NoteEdge[], cards: ReadonlySet<string>, propertyOf: (label: string) => string): PropertyChange[] {
	const key = (e: NoteEdge) => `${e.from}\u0000${propertyOf(e.label)}\u0000${e.to}`;
	const had = new Set(before.map(key));
	const has = new Set(now.map(key));
	const out = new Map<string, PropertyChange>();
	const change = (e: NoteEdge, add: boolean) => out.set(key(e), { path: e.from, property: propertyOf(e.label), target: e.to, add });
	for (const e of now) if (e.from !== e.to && !had.has(key(e))) change(e, true);
	for (const e of before) if (e.from !== e.to && !has.has(key(e)) && cards.has(e.fromNode) && cards.has(e.toNode)) change(e, false);
	return [...out.values()];
}

/** A property's list of links with one added or taken out; null when nothing changes. */
export function withLink(value: unknown, link: string, isTarget: (link: string) => boolean, add: boolean): unknown[] | null {
	const list: unknown[] = Array.isArray(value) ? [...(value as unknown[])] : value == null || value === "" ? [] : [value];
	const at = list.findIndex((v) => {
		const path = linkPath(v);
		return path !== null && isTarget(path);
	});
	if (add) return at >= 0 ? null : [...list, link];
	if (at < 0) return null;
	list.splice(at, 1);
	return list;
}
