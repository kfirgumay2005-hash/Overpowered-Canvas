import { expect, it } from "vitest";
import { readEdge, readNode } from "../../data/validate";
import { cleanColors } from "./colors";

it("keeps only real colors of known effects", () => {
	expect(cleanColors({ neon: { 1: "#FF0000", 2: "red", 9: "#000000" }, other: { 1: "#000000" }, glow: {}, glass: null })).toEqual({ neon: { 1: "#FF0000" } });
	expect(cleanColors(null)).toEqual({});
});

it("the file keeps the colors of effects and symbols", () => {
	expect(readNode({ effect: "neon", effectColors: { 1: "#112233", 3: "x" }, symbolColors: { lines: "#00ff00", foo: "#000000" } })).toMatchObject({ effect: "neon", effectColors: { 1: "#112233" }, symbolColors: { lines: "#00ff00" } });
	expect(readEdge({ flow: "dots", flowColors: { 1: "#112233" } })).toMatchObject({ flowColors: { 1: "#112233" } });
});
