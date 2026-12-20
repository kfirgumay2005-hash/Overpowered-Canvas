import { expect, it } from "vitest";
import { copySize } from "./images";

it("shows large pictures from a copy only while they are small", () => {
	expect(copySize(100, 4000)).toBe(256);
	expect(copySize(700, 4000)).toBe(1024);
	expect(copySize(1100, 4000)).toBe(0);
	expect(copySize(100, 800)).toBe(0);
	expect(copySize(1000, 1450)).toBe(0);
});
