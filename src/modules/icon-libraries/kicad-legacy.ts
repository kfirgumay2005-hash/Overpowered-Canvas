/**
 * Symbol libraries of KiCad 5 and before (.lib) → the format of today (.kicad_sym), which is what is
 * kept in the vault. Pure, unit-tested.
 */
import { readLists } from "./kicad";

const words = (line: string): string[] => line.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? [];
const plain = (word = ""): string => (word.startsWith('"') ? word.slice(1, -1).replace(/\\(.)/g, "$1") : word);
const quote = (text: string): string => `"${text.replace(/[\\"]/g, "\\$&")}"`;
const num = (word: string | undefined): number => {
	const n = Number(word);
	return Number.isFinite(n) ? n : 0;
};
/** Thousandths of an inch → millimetres. */
const mm = (mils: number): number => Math.round(mils * 254) / 10000 + 0;
const at = (word: string | undefined): number => mm(num(word));

/** "~RESET~/A": the line above starts and ends at a tilde; today it is "~{RESET}/A". */
const overbar = (name: string): string => (name === "~" ? "" : name.replace(/~([^~\s]*)~?/g, (_, over: string) => (over ? `~{${over}}` : "")));

const TOWARDS: Record<string, number> = { R: 0, U: 90, L: 180, D: 270 };
const TYPES: Record<string, string> = { I: "input", O: "output", B: "bidirectional", T: "tri_state", P: "passive", U: "unspecified", W: "power_in", w: "power_out", C: "open_collector", E: "open_emitter", N: "no_connect" };
const STYLES: Record<string, string> = { I: "inverted", C: "clock", CI: "inverted_clock", IC: "inverted_clock", L: "input_low", CL: "clock_low", V: "output_low", F: "edge_clock_high", X: "non_logic" };
const JUSTIFY: Record<string, string> = { L: "left", R: "right", T: "top", B: "bottom" };

const look = (thickness: string | undefined, fill: string | undefined): string =>
	`(stroke (width ${at(thickness)}) (type default)) (fill (type ${fill === "F" ? "outline" : fill === "f" ? "background" : "none"}))`;

/** One line of a symbol's drawing: the part and drawing style it belongs to, and what it is today. */
function draw(w: string[]): { unit: number; style: number; body: string } | null {
	const of = (i: number, body: string) => ({ unit: num(w[i]), style: num(w[i + 1]), body });
	switch (w[0]) {
		case "S":
			return of(5, `(rectangle (start ${at(w[1])} ${at(w[2])}) (end ${at(w[3])} ${at(w[4])}) ${look(w[7], w[8])})`);
		case "C":
			return of(4, `(circle (center ${at(w[1])} ${at(w[2])}) (radius ${at(w[3])}) ${look(w[6], w[7])})`);
		case "P":
		case "B": {
			const count = Math.min(num(w[1]), (w.length - 5) >> 1);
			const points = Array.from({ length: Math.max(0, count) }, (_, i) => `(xy ${at(w[5 + i * 2])} ${at(w[6 + i * 2])})`);
			return of(2, `(${w[0] === "B" ? "bezier" : "polyline"} (pts ${points.join(" ")}) ${look(w[4], w[5 + count * 2])})`);
		}
		case "A": {
			// Tenths of a degree, counterclockwise; never more than half a circle, whatever the order.
			const start = num(w[4]);
			let span = (((num(w[5]) - start) % 3600) + 3600) % 3600;
			if (span > 1800) span -= 3600;
			const on = (tenths: number) => {
				const a = (tenths * Math.PI) / 1800;
				return `${mm(num(w[1]) + num(w[3]) * Math.cos(a))} ${mm(num(w[2]) + num(w[3]) * Math.sin(a))}`;
			};
			return of(6, `(arc (start ${on(start)}) (mid ${on(start + span / 2)}) (end ${on(start + span)}) ${look(w[8], w[9])})`);
		}
		case "T": {
			if (num(w[5])) return null;
			const text = w[8]?.startsWith('"') ? plain(w[8]) : (w[8] ?? "").replace(/~/g, " ");
			const justify = [JUSTIFY[w[11] ?? ""], JUSTIFY[w[12] ?? ""]].filter(Boolean).join(" ");
			return of(6, `(text ${quote(text)} (at ${at(w[2])} ${at(w[3])} ${num(w[1])}) (effects (font (size ${at(w[4])} ${at(w[4])}))${justify ? ` (justify ${justify})` : ""}))`);
		}
		case "X": {
			const shape = w[12] ?? "";
			const hidden = shape.startsWith("N");
			const font = (size: string | undefined) => `(effects (font (size ${at(size)} ${at(size)})))`;
			return of(
				9,
				`(pin ${TYPES[w[11] ?? ""] ?? "unspecified"} ${STYLES[hidden ? shape.slice(1) : shape] ?? "line"} (at ${at(w[3])} ${at(w[4])} ${TOWARDS[w[6] ?? ""] ?? 0}) (length ${at(w[5])})${hidden ? " (hide yes)" : ""} (name ${quote(overbar(plain(w[1])))} ${font(w[8])}) (number ${quote(overbar(plain(w[2])))} ${font(w[7])}))`,
			);
		}
	}
	return null;
}

/** The file as a .kicad_sym one; null when it isn't an old library. */
export function fromLegacy(text: string): string | null {
	if (!/^\uFEFF?\s*EESchema-LIBRARY\b/i.test(text)) return null;
	const out: string[] = [];
	let def: { name: string; head: string; ref: string; aliases: string[]; parts: Map<string, string[]>; drawing: boolean } | null = null;
	for (const line of text.split(/\r?\n/)) {
		const w = words(line);
		if (w[0] === "DEF") {
			// A leading tilde only hides the name.
			const name = plain(w[1]).replace(/^~/, "");
			const gap = at(w[4]);
			def = {
				name,
				head: `(pin_numbers (hide ${w[5] === "N" ? "yes" : "no"})) (pin_names (offset ${gap})${w[6] === "N" ? " (hide yes)" : ""})${w[9] === "P" ? " (power)" : ""} (exclude_from_sim no) (in_bom yes) (on_board yes)`,
				ref: plain(w[2]),
				aliases: [],
				parts: new Map(),
				drawing: false,
			};
		} else if (!def) continue;
		else if (w[0] === "ALIAS") def.aliases.push(...w.slice(1).map((a) => plain(a).replace(/^~/, "")));
		else if (w[0] === "DRAW") def.drawing = true;
		else if (w[0] === "ENDDRAW") def.drawing = false;
		else if (w[0] === "ENDDEF") {
			const { name, ref } = def;
			const named = (value: string) =>
				[["Reference", ref], ["Value", value]].map(([key, v]) => `(property "${key}" ${quote(v!)} (at 0 0 0) (effects (font (size 1.27 1.27))))`).join(" ");
			const parts = [...def.parts].map(([id, bodies]) => `(symbol ${quote(`${name}_${id}`)} ${bodies.join("\n")})`);
			if (name) {
				out.push(`(symbol ${quote(name)} ${def.head} ${named(name)}\n${parts.join("\n")})`);
				for (const alias of def.aliases) if (alias) out.push(`(symbol ${quote(alias)} (extends ${quote(name)}) ${named(alias)})`);
			}
			def = null;
		} else if (def.drawing) {
			const item = draw(w);
			if (!item) continue;
			const id = `${item.unit}_${item.style}`;
			def.parts.set(id, [...(def.parts.get(id) ?? []), item.body]);
		}
	}
	return `(kicad_symbol_lib (version 20231120) (generator "overpowered_canvas")\n${out.join("\n")}\n)`;
}

/** The descriptions that come beside an old library: nothing in them to draw. */
export const isLegacyDocs = (text: string): boolean => /^\uFEFF?\s*EESchema-DOCLIB\b/i.test(text);

export interface SymbolDocs {
	about: string;
	keywords: string;
}

/** The descriptions of a .dcm file, by symbol name; null when it isn't one. */
export function readDocs(text: string): Map<string, SymbolDocs> | null {
	if (!isLegacyDocs(text)) return null;
	const docs = new Map<string, SymbolDocs>();
	let now: SymbolDocs | null = null;
	for (const line of text.split(/\r?\n/)) {
		const m = /^(\$CMP|\$ENDCMP|D|K)\b\s*(.*?)\s*$/.exec(line);
		if (m?.[1] === "$CMP") docs.set(m[2]!.replace(/^~/, ""), (now = { about: "", keywords: "" }));
		else if (m?.[1] === "$ENDCMP") now = null;
		else if (now && m?.[1] === "D") now.about = m[2]!;
		else if (now && m?.[1] === "K") now.keywords = m[2]!;
	}
	return docs;
}

/** A .kicad_sym file with descriptions for the symbols that have none of their own. */
export function addDocs(text: string, docs: ReadonlyMap<string, SymbolDocs>): string {
	const lib = readLists(text)?.[0];
	if (!Array.isArray(lib)) return text;
	const wanted = new Map<string, string>();
	for (const s of lib) {
		if (!Array.isArray(s) || s[0] !== "symbol" || typeof s[1] !== "string") continue;
		const doc = docs.get(s[1]);
		if (!doc) continue;
		const has = (name: string) => s.some((p) => Array.isArray(p) && p[0] === "property" && p[1] === name);
		const property = (name: string, value: string) => (value && !has(name) ? ` (property "${name}" ${quote(value)} (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))` : "");
		const added = property("ki_keywords", doc.keywords) + property("Description", doc.about);
		if (added) wanted.set(s[1], added);
	}
	// The parts of a symbol have names of their own ("R_1_1"), so each of these is found once.
	return text.replace(/\(\s*symbol\s+("(?:[^"\\]|\\.)*")(\s*\(extends\s+"(?:[^"\\]|\\.)*"\s*\))?/g, (head, name: string) => {
		const added = wanted.get(plain(name));
		wanted.delete(plain(name));
		return added ? head + added : head;
	});
}
