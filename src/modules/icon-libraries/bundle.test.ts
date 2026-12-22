import { describe, expect, it } from "vitest";
import { readBundle, writeBundle } from "./bundle";

describe("library bundle", () => {
	it("comes back as it was", () => {
		const bundle = { libraries: [{ file: "Device.kicad_sym", title: "Parts", text: '(kicad_symbol_lib "x\\n")' }, { file: "a.excalidrawlib", text: "{}" }], names: { k1: "Sun" } };
		expect(readBundle(writeBundle(bundle))).toEqual(bundle);
	});
	it("leaves other files alone", () => {
		for (const text of ["", "{}", '{"type":"excalidrawlib"}', '{"note":"overpowered-canvas-libraries"}']) expect(readBundle(text)).toBeNull();
	});
	it("takes only what is sound, and says when the file is broken", () => {
		expect(readBundle('{"type":"overpowered-canvas-libraries","libraries":[null,{"file":1},{"file":"a","text":"b","title":" "}],"names":{"a":1,"b":"B"}}')).toEqual({ libraries: [{ file: "a", text: "b" }], names: { b: "B" } });
		expect(() => readBundle('{"type":"overpowered-canvas-libraries","libra')).toThrow();
	});
});
