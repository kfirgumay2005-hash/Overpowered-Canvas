// Which cards a filter keeps (pure, unit-tested).

export interface FilterCard {
	id: string;
	/** "" when it has none. */
	color: string;
	tags: readonly string[];
	group: boolean;
	/** Cards and groups this one lies in. */
	inside: readonly string[];
}

export interface FilterSpec {
	/** Any of these colors. */
	colors: readonly string[];
	/** Any of these tags ("project" also keeps "project/alpha"). */
	tags: readonly string[];
	/** Only these cards and the ones joined to them by edges. */
	around?: readonly string[];
}

export const isEmpty = (f: FilterSpec) => !f.colors.length && !f.tags.length && !f.around?.length;

/** Every part of the filter that is set must match. A kept group keeps what is in it, and a kept card keeps the groups around it. */
export function keptBy(filter: FilterSpec, cards: readonly FilterCard[], edges: readonly { from: string; to: string }[]): Set<string> {
	const near = new Set(filter.around ?? []);
	for (const e of edges) {
		if (filter.around?.includes(e.from)) near.add(e.to);
		if (filter.around?.includes(e.to)) near.add(e.from);
	}
	const tags = filter.tags.map((t) => t.toLowerCase());
	const hit = (c: FilterCard) =>
		(!filter.colors.length || filter.colors.includes(c.color)) &&
		(!tags.length || c.tags.some((t) => tags.some((w) => t.toLowerCase() === w || t.toLowerCase().startsWith(`${w}/`)))) &&
		(!near.size || near.has(c.id));
	const direct = new Set(cards.filter(hit).map((c) => c.id));
	const groups = new Set(cards.filter((c) => c.group && direct.has(c.id)).map((c) => c.id));
	const kept = new Set(direct);
	for (const c of cards) {
		if (c.inside.some((g) => groups.has(g))) kept.add(c.id);
		if (direct.has(c.id)) for (const g of c.inside) kept.add(g);
	}
	return kept;
}

/** `#tags` written in a card's text (not in code). */
export function tagsInText(text: string): string[] {
	return [...text.replace(/```[\s\S]*?```|`[^`]*`/g, "").matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]!);
}
