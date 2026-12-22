import { describe, expect, it } from "vitest";
import { drawSymbol, packSymbols, parseSymbols, readLists } from "./kicad";

const pin = (number: string, at: string, extra = "") => `(pin passive line (at ${at}) (length 1.27) ${extra} (name "") (number "${number}"))`;
const R = `(symbol "R" (pin_numbers (hide yes)) (pin_names (offset 0))
	(property "Reference" "R" (at 2.032 0 90))
	(symbol "R_0_1" (rectangle (start -1.016 -2.54) (end 1.016 2.54) (stroke (width 0.254) (type default)) (fill (type none))))
	(symbol "R_1_1" ${pin("1", "0 3.81 270")} ${pin("2", "0 -3.81 90")}))`;
const lib = (...symbols: string[]) => `(kicad_symbol_lib (version 20251024) (generator "x")\n${symbols.join("\n")})`;
const only = (text: string) => parseSymbols(text)![0]!.symbol!;

describe("readLists", () => {
	it("reads lists, strings and escapes", () => {
		expect(readLists('(a "b (c) \\"d\\"" (e 1.5))')).toEqual([["a", 'b (c) "d"', ["e", "1.5"]]]);
	});
	it("refuses what isn't balanced", () => {
		expect(readLists("(a")).toBeNull();
		expect(readLists("a)")).toBeNull();
	});
});

describe("parseSymbols", () => {
	it("refuses other files", () => {
		for (const text of ["", "{}", "(kicad_sch (version 1))", "(kicad_symbol_lib (symbol"]) expect(parseSymbols(text)).toBeNull();
	});
	it("reads a resistor with its pins on the grid", () => {
		const icons = parseSymbols(lib(R))!;
		expect(icons.map((i) => i.name)).toEqual(["R"]);
		const { width, height, pins } = drawSymbol(icons[0]!.symbol!);
		expect([width, height]).toEqual([40, 120]);
		expect(pins).toEqual([["1", 20, 0, "top"], ["2", 20, 120, "bottom"]]);
		expect(icons[0]!.symbol).toMatchObject({ ref: "R", unit: 0, showNumbers: false });
	});
	it("gives a symbol the drawing of the one it extends", () => {
		const icons = parseSymbols(lib(R, '(symbol "R_Big" (extends "R") (property "Reference" "RB"))'))!;
		expect(icons.map((i) => [i.name, i.symbol!.ref, i.symbol!.pins.length])).toEqual([["R", "R", 2], ["R_Big", "RB", 2]]);
		// Going round in circles, or to a symbol that isn't there.
		expect(parseSymbols(lib('(symbol "A" (extends "A"))', '(symbol "B" (extends "C"))'))).toEqual([]);
	});
	it("splits a component into its parts, without the other drawing style", () => {
		const gate = (u: number, s = 1) => `(symbol "X_${u}_${s}" ${pin(String(u), "0 0 0")})`;
		const icons = parseSymbols(lib(`(symbol "X" (symbol "X_0_1" (circle (center 0 0) (radius 2.54))) ${gate(1)} ${gate(1, 2)} ${gate(2)})`))!;
		expect(icons.map((i) => i.name)).toEqual(["X A", "X B"]);
		expect(icons.map((i) => i.symbol!.pins.map((p) => p.id))).toEqual([["1"], ["2"]]);
		expect(icons.every((i) => i.symbol!.shapes.length === 1)).toBe(true);
	});
	it("keeps one pin for each place, and leaves out hidden ones", () => {
		const s = only(lib(`(symbol "X" (symbol "X_1_1" ${pin("1", "0 0 0")} ${pin("2", "0 0 0")} ${pin("1", "5.08 0 0")} ${pin("4", "10.16 0 0", "hide")} ${pin("5", "10.16 0 0", "(hide yes)")}))`));
		expect(s.pins.map((p) => p.id)).toEqual(["1", "1#2"]);
	});
	it("keeps the pin of a power symbol even when it is hidden", () => {
		expect(only(lib(`(symbol "GND" (power) (symbol "GND_1_1" ${pin("1", "0 0 270", "hide")}))`))).toMatchObject({ power: true, pins: [{ id: "1" }] });
	});
});

describe("drawSymbol", () => {
	it("turns and mirrors the pins with the drawing", () => {
		const s = only(lib(R.replace("0 3.81 270", "-2.54 3.81 270")));
		const pins = (turn: 0 | 90 | 180 | 270, mirror = false) => {
			const d = drawSymbol(s, turn, mirror);
			return d.pins.map(([id, x, y, side]) => [id, x - d.origin[0], y - d.origin[1], side]);
		};
		expect(pins(0)).toEqual([["1", -40, -60, "top"], ["2", 0, 60, "bottom"]]);
		expect(pins(90)).toEqual([["1", 60, -40, "right"], ["2", -60, 0, "left"]]);
		expect(pins(180)).toEqual([["1", 40, 60, "bottom"], ["2", 0, -60, "top"]]);
		expect(pins(270)).toEqual([["1", -60, 40, "left"], ["2", 60, 0, "right"]]);
		expect(pins(0, true)).toEqual([["1", 40, -60, "top"], ["2", 0, 60, "bottom"]]);
	});
	it("draws arcs, circles, curves, texts and every kind of pin", () => {
		const styles = ["line", "inverted", "clock", "inverted_clock", "input_low", "clock_low", "output_low", "edge_clock_high", "non_logic"];
		const body = `(arc (start 0 -1.524) (mid -0.508 -1.902) (end -1.016 -1.524)) (arc (start 0 0) (mid 1 0) (end 2 0)) (circle (center 0 0) (radius 2.54) (fill (type background))) (bezier (pts (xy 0 0) (xy 1 1) (xy 2 1) (xy 3 0))) (polyline (pts (xy 0 0) (xy 1 1)) (stroke (width -1)) (fill (type color) (color 1 2 300 0.5)))
			(text "A<b>" (at 0 0.6 900) (effects (font (size 2.54 2.54)) (justify left top)))`;
		const pins = styles.map((s, i) => `(pin input ${s} (at ${i * 2.54} 0 ${(i % 4) * 90}) (length 2.54) (name "~{RESET}/A_{0}") (number "${i}"))`).join("");
		const s = only(lib(`(symbol "X" (symbol "X_1_1" ${body} ${pins}))`));
		for (const turn of [0, 90, 180, 270] as const) {
			const { svg, width, height } = drawSymbol(s, turn, turn === 90);
			expect(svg).not.toMatch(/NaN|undefined|Infinity|<b>/);
			expect(svg).toContain('<tspan text-decoration="overline">RESET</tspan>/A0');
			expect(svg).toContain("rgba(1,2,255,0.5)");
			expect(width % 20 || height % 20).toBe(0);
		}
	});
	it("goes the right way round an arc", () => {
		const arc = (mid: string) => drawSymbol(only(lib(`(symbol "X" (symbol "X_1_1" (arc (start -2.54 0) (mid ${mid}) (end 2.54 0))))`)));
		// Over the top (y up in KiCad), then under it.
		expect(arc("0 2.54").svg).toContain("A40 40 0 0 1 40 0");
		expect(arc("0 -2.54").svg).toContain("A40 40 0 0 0 40 0");
		expect(arc("0 2.54").origin[1]).toBe(60);
		expect(arc("0 -2.54").origin[1]).toBe(20);
	});
	it("survives a broken file and lets nothing out into the markup", () => {
		const s = parseSymbols(lib('(symbol "\\"><script>" (symbol "X_1_1" (arc (start x)) (circle) (rectangle) (polyline) (text) (text "<script>" (at 0 0 0)) (pin) (pin a b (at 1 2 45) (name "<script>") (number "<script>"))))'))!;
		for (const icon of s) expect(drawSymbol(icon.symbol!).svg).not.toMatch(/NaN|undefined|Infinity|<script/);
	});
});

describe("packSymbols", () => {
	it("takes out only the space between things", () => {
		const text = lib(R, '(symbol "A  B" (symbol "A  B_1_1" (text "x \\" \n  y" (at 0 0 0))))');
		expect(packSymbols(text).length).toBeLessThan(text.length);
		expect(parseSymbols(packSymbols(text))).toEqual(parseSymbols(text));
	});
});
