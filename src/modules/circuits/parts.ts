/** The list of parts of a circuit, as a Markdown table. Pure, unit-tested. */
import type { SymbolInfo } from "../../data/schema";

type Part = Pick<SymbolInfo, "label" | "value" | "name" | "unit" | "pins" | "joint">;

/** "R1 10k" was one text before numbers and values were kept apart. */
export function numberAndValue({ label = "", value }: Pick<SymbolInfo, "label" | "value">): { number: string; value: string } {
	const m = value ? null : /^(\p{L}+\d+)\s+(.+)$/u.exec(label.trim());
	return m ? { number: m[1]!, value: m[2]! } : { number: label.trim(), value: value ?? "" };
}

/** Ground and supply symbols are called what they are; they are not parts. */
const isPart = (s: Part) => !s.joint && !(s.pins.length === 1 && s.label === s.name);

export interface PartsRow {
	numbers: string[];
	value: string;
	part: string;
	count: number;
}

const inOrder = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

export function partsRows(symbols: readonly Part[]): PartsRow[] {
	const rows = new Map<string, PartsRow>();
	const chips = new Set<string>();
	for (const s of symbols.filter(isPart)) {
		const { number, value } = numberAndValue(s);
		const key = JSON.stringify([s.name, value]);
		let row = rows.get(key);
		if (!row) rows.set(key, (row = { numbers: [], value, part: s.name, count: 0 }));
		if (s.unit && number) {
			// Several gates with one number are one chip.
			const chip = JSON.stringify([key, number]);
			if (chips.has(chip)) continue;
			chips.add(chip);
		}
		row.count++;
		if (number) row.numbers.push(number);
	}
	for (const row of rows.values()) row.numbers.sort(inOrder);
	return [...rows.values()].sort((a, b) => inOrder(a.numbers[0] ?? "\uffff", b.numbers[0] ?? "\uffff") || inOrder(a.part, b.part));
}

const cell = (text: string) => text.replace(/[\\|`*_[\]<>$~=#]/g, "\\$&").replace(/\s+/g, " ").trim();

export function partsTable(rows: readonly PartsRow[], heads: { numbers: string; value: string; part: string; count: string }): string {
	const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
	return [
		line([heads.numbers, heads.value, heads.part, heads.count].map(cell)),
		"| --- | --- | --- | --- |",
		...rows.map((r) => line([r.numbers.map(cell).join(", "), cell(r.value), cell(r.part), String(r.count)])),
	].join("\n");
}

/** The card's text with the new table in place of its old one; what the user wrote around it stays. */
export function withTable(text: string, table: string): string {
	const lines = text.split("\n");
	const row = (line: string | undefined) => !!line?.trimStart().startsWith("|");
	const start = lines.findIndex((line, i) => row(line) && row(lines[i + 1]));
	if (start < 0) return text.trim() ? `${text.trimEnd()}\n\n${table}` : table;
	let end = start;
	while (row(lines[end])) end++;
	return [...lines.slice(0, start), table, ...lines.slice(end)].join("\n");
}
