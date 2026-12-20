// Reads a web page's title, description, picture and site name out of its HTML (pure, unit-tested).
import type { LinkPreview } from "../../data/schema";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };

export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
		if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
		const code = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
	});
}

const tidy = (s: string | undefined, max: number) => {
	const t = decodeEntities(s ?? "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
	return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

function attributes(tag: string): Record<string, string> {
	const out: Record<string, string> = {};
	for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
	return out;
}

export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

/** Null when the page says nothing about itself. */
export function readPreview(html: string, url: string): LinkPreview | null {
	const head = html.slice(0, 400_000);
	const meta = new Map<string, string>();
	for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
		const a = attributes(m[0]);
		const key = (a.property ?? a.name ?? "").toLowerCase();
		if (key && a.content && !meta.has(key)) meta.set(key, a.content);
	}
	const title = tidy(meta.get("og:title") ?? meta.get("twitter:title") ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1], 200);
	if (!title) return null;
	const out: LinkPreview = { title };
	const description = tidy(meta.get("og:description") ?? meta.get("twitter:description") ?? meta.get("description"), 400);
	if (description) out.description = description;
	out.site = tidy(meta.get("og:site_name"), 80) || hostOf(url);
	const image = meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image");
	if (image) {
		try {
			const full = new URL(decodeEntities(image), url);
			if (/^https?:$/.test(full.protocol)) out.image = full.href;
		} catch {
			// Not an address.
		}
	}
	return out;
}
