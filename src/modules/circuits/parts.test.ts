import { describe, expect, it } from "vitest";
import type { SymbolPin } from "../../data/schema";
import { numberAndValue, partsRows, partsTable, withTable } from "./parts";

const pins: SymbolPin[] = [["1", 0, 0, "top"], ["2", 0, 0, "bottom"]];
const r = (label: string, value?: string) => ({ name: "R", pins, label, value });

describe("numberAndValue", () => {
	it("splits what used to be one text", () => {
		expect(numberAndValue({ label: "R1 10k" })).toEqual({ number: "R1", value: "10k" });
		expect(numberAndValue({ label: "R1", value: "1 k" })).toEqual({ number: "R1", value: "1 k" });
		expect(numberAndValue({ label: "Main fuse" })).toEqual({ number: "Main fuse", value: "" });
		expect(numberAndValue({})).toEqual({ number: "", value: "" });
	});
});

describe("partsRows", () => {
	it("groups equal parts, in the order of their numbers", () => {
		expect(partsRows([r("R10", "1k"), r("R2 1k"), r("R1", "220"), { name: "LED", pins, label: "D1" }])).toEqual([
			{ numbers: ["D1"], value: "", part: "LED", count: 1 },
			{ numbers: ["R1"], value: "220", part: "R", count: 1 },
			{ numbers: ["R2", "R10"], value: "1k", part: "R", count: 2 },
		]);
	});
	it("counts the gates of one chip once, and leaves out power symbols and joints", () => {
		const gate = (unit: number, label: string) => ({ name: "74LS00", unit, pins, label });
		const gnd = { name: "GND", pins: pins.slice(0, 1), label: "GND" };
		expect(partsRows([gate(1, "U1"), gate(2, "U1"), gate(1, "U2"), gnd, { name: "", pins, joint: true }])).toEqual([{ numbers: ["U1", "U2"], value: "", part: "74LS00", count: 2 }]);
	});
});

it("partsTable keeps the table whole", () => {
	expect(partsTable([{ numbers: ["R1", "R2"], value: "1|2", part: "R_US", count: 2 }], { numbers: "No.", value: "Value", part: "Part", count: "Count" })).toBe("| No. | Value | Part | Count |\n| --- | --- | --- | --- |\n| R1, R2 | 1\\|2 | R\\_US | 2 |");
});

it("withTable replaces only the table", () => {
	expect(withTable("# Parts\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOrder soon", "| new |\n| --- |")).toBe("# Parts\n\n| new |\n| --- |\n\nOrder soon");
	expect(withTable("Only text", "| t |")).toBe("Only text\n\n| t |");
	expect(withTable("", "| t |")).toBe("| t |");
});
