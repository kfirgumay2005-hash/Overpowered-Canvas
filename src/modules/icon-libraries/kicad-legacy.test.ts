import { describe, expect, it } from "vitest";
import { drawSymbol, parseSymbols } from "./kicad";
import { addDocs, fromLegacy, isLegacyDocs, readDocs } from "./kicad-legacy";

const lib = (...lines: string[]) => ["EESchema-LIBRARY Version 2.4", "#encoding utf-8", ...lines, "#", "#End Library"].join("\r\n");
const def = (head: string, ...draw: string[]) => [`DEF ${head}`, 'F0 "R" 80 0 50 V V C CNN', "$FPLIST", " R_*", "$ENDFPLIST", "DRAW", ...draw, "ENDDRAW", "ENDDEF"].join("\n");
const read = (text: string) => parseSymbols(fromLegacy(text)!)!.map((i) => i.symbol!);

describe("fromLegacy", () => {
	it("leaves other files alone", () => {
		for (const text of ["", "{}", "(kicad_symbol_lib)", "EESchema-DOCLIB  Version 2.0"]) expect(fromLegacy(text)).toBeNull();
		expect(isLegacyDocs("EESchema-DOCLIB  Version 2.0\n#")).toBe(true);
	});
	it("reads a resistor, its alias and its pins", () => {
		const [r, big] = read(lib(def("R R 0 0 N Y 1 F N\nALIAS R_Big", "S -40 -100 40 100 0 1 10 N", "X ~ 1 0 150 50 D 50 50 1 1 P", "X ~ 2 0 -150 50 U 50 50 1 1 P")));
		expect(drawSymbol(r!).pins).toEqual([["1", 20, 0, "top"], ["2", 20, 120, "bottom"]]);
		expect(r).toMatchObject({ name: "R", ref: "R", showNumbers: false, power: false });
		expect(big).toMatchObject({ name: "R_Big", pins: [{ id: "1" }, { id: "2" }] });
	});
	it("reads parts, hidden pins, power symbols and lines above names", () => {
		const s = read(lib(def("~GATE U 0 20 Y Y 2 F N", "C 0 0 50 0 1 0 f", "X ~RESET~/A 1 -200 0 100 R 50 50 1 1 I I", "X B 2 -200 0 100 R 50 50 2 1 O", "X B 2 -200 0 100 R 50 50 2 2 O", "X VCC 3 0 200 100 D 50 50 0 1 W N"), def("GND #PWR 0 0 Y Y 1 F P", "X GND 1 0 0 0 D 50 50 1 1 W N")));
		expect(s.map((x) => [x.name, x.unit, x.power, x.pins.map((p) => [p.id, p.name, p.style])])).toEqual([
			["GATE", 1, false, [["1", "~{RESET}/A", "inverted"]]],
			["GATE", 2, false, [["2", "B", "line"]]],
			["GND", 0, true, [["1", "GND", "line"]]],
		]);
	});
	it("turns an arc the short way, whichever end comes first", () => {
		const mid = (a: string) => {
			const s = read(lib(def("X U 0 0 Y Y 1 F N", `A 0 0 100 ${a} 0 1 0 N 0 0 0 0`)))[0]!.shapes[0]!;
			return s.k === "arc" ? s.pts[1].map(Math.round) : null;
		};
		expect(mid("0 900")).toEqual([28, -28]);
		expect(mid("900 0")).toEqual([28, -28]);
		expect(mid("-899 899")).toEqual([40, 0]);
	});
	it("survives broken lines", () => {
		const s = read(lib(def("X U", "S", "C", "P 5 0 1 10 0 0", "B 4", "A", "T", 'T 0 0 0 50 0 0 0 "a \\"b" Normal 0 C C', "X", "X (a) \")( 0")));
		for (const x of s) expect(drawSymbol(x).svg).not.toMatch(/NaN|undefined|Infinity/);
	});
});

describe("descriptions of old libraries", () => {
	const docs = readDocs("EESchema-DOCLIB  Version 2.0\n#\n$CMP R\nD A \"plain\" resistor\nK res ohm\nF http://x\n$ENDCMP\nD stray\n$CMP R_Big\nD Large one\n$ENDCMP\n#End Doc Library")!;
	it("are read", () => {
		expect([...docs]).toEqual([["R", { about: 'A "plain" resistor', keywords: "res ohm" }], ["R_Big", { about: "Large one", keywords: "" }]]);
		expect(readDocs("EESchema-LIBRARY Version 2.4")).toBeNull();
	});
	it("go into the library once, and change nothing that is drawn", () => {
		const plain = fromLegacy(lib(def("R R 0 0 N Y 1 F N\nALIAS R_Big", "X ~ 1 0 150 50 D 50 50 1 1 P")))!;
		const text = addDocs(plain, docs);
		const icons = parseSymbols(text)!;
		expect(icons.map((i) => [i.name, i.about, i.tags])).toEqual([["R", 'A "plain" resistor', "res ohm"], ["R_Big", "Large one", "res ohm"]]);
		expect(icons.map((i) => i.elements)).toEqual(parseSymbols(plain)!.map((i) => i.elements));
		expect(addDocs(text, docs)).toBe(text);
	});
});
