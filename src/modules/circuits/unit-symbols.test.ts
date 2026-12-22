import { expect, it } from "vitest";
import { en } from "../../i18n/locales/en";
import { insertSymbol, UNIT_SYMBOLS, type UnitSymbol } from "./unit-symbols";

it("inserts at the caret, over the selection, and within the length", () => {
	expect(insertSymbol("10", 2, 2, "k", 80)).toEqual({ text: "10k", caret: 3 });
	expect(insertSymbol("10 5%", 3, 3, "±", 80)).toEqual({ text: "10 ±5%", caret: 4 });
	expect(insertSymbol("10kV", 3, 4, "Ω", 80)).toEqual({ text: "10kΩ", caret: 4 });
	expect(insertSymbol("1234", 4, 4, "Hz", 5)).toBeNull();
});

it("every symbol is there once and has a name", () => {
	const all = UNIT_SYMBOLS.flatMap((g): UnitSymbol<string>[] => g.symbols);
	expect(new Set(all.map((s) => s.text)).size).toBe(all.length);
	for (const s of all) expect(en).toHaveProperty([`circuits.sign.${s.name}`]);
});
