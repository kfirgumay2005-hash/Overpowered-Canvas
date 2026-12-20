import { describe, expect, it } from "vitest";
import { linksInText } from "./bundle";
import { docx, inlineRuns, pptx, xml } from "./office";
import { crc32, zip } from "./zip";

const enc = new TextEncoder();
/** Reads back a stored ZIP through its central directory, checking sizes, offsets and checksums. */
function unzip(data: Uint8Array): Record<string, Uint8Array> {
	const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
	const end = data.length - 22;
	expect(v.getUint32(end, true)).toBe(0x06054b50);
	const out: Record<string, Uint8Array> = {};
	let at = v.getUint32(end + 16, true);
	for (let i = 0; i < v.getUint16(end + 10, true); i++) {
		expect(v.getUint32(at, true)).toBe(0x02014b50);
		const size = v.getUint32(at + 24, true);
		const nameLen = v.getUint16(at + 28, true);
		const local = v.getUint32(at + 42, true);
		const name = new TextDecoder().decode(data.subarray(at + 46, at + 46 + nameLen));
		expect(v.getUint32(local, true)).toBe(0x04034b50);
		const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
		const body = data.slice(start, start + size);
		expect(crc32(body)).toBe(v.getUint32(at + 16, true));
		out[name] = body;
		at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
	}
	return out;
}
/** Every tag closed in order: enough to catch a broken part. */
function wellFormed(source: string): boolean {
	const open: string[] = [];
	for (const m of source.replace(/<\?[^>]*\?>/g, "").matchAll(/<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot);)/g)) {
		if (!m[2]) return false;
		if (m[1]) {
			if (open.pop() !== m[2]) return false;
		} else if (!m[4]) open.push(m[2]);
	}
	return !open.length;
}
const picture = { png: new Uint8Array([1, 2, 3]), width: 800, height: 400 };
const parts = (file: Uint8Array) => Object.fromEntries(Object.entries(unzip(file)).map(([k, d]) => [k, new TextDecoder().decode(d)]));

it("writes a ZIP that reads back", () => {
	expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
	const files = unzip(zip([{ path: "a/קובץ.md", data: "שלום" }, { path: "b.bin", data: new Uint8Array([0, 255]) }]));
	expect(new TextDecoder().decode(files["a/קובץ.md"])).toBe("שלום");
	expect([...files["b.bin"]!]).toEqual([0, 255]);
});

describe("office files", () => {
	it("writes a Word file whose parts are all well formed", () => {
		const p = parts(docx("T & <x>", '# כותרת\n- [x] done\n  - **bold** [site](https://e.com/?a=1&b="2")\n```\n<code>\n```\nbad \u0001 char', picture));
		for (const [name, body] of Object.entries(p)) if (!name.endsWith(".png")) expect([name, wellFormed(body)]).toEqual([name, true]);
		const doc = p["word/document.xml"]!;
		expect(doc).toContain("<w:bidi/>");
		expect(doc).toContain("☑ done");
		expect(doc).toContain('w:ilvl w:val="1"');
		expect(doc).toContain("&lt;code&gt;");
		expect(doc).not.toContain("\u0001");
	});
	it("writes one slide per picture, every relation pointing at a part", () => {
		const p = parts(pptx([{ ...picture, name: "One", text: "a < b" }, { ...picture, name: "Two", text: "" }], "#1E1E1E"));
		for (const [name, body] of Object.entries(p)) {
			if (name.endsWith(".png")) continue;
			expect([name, wellFormed(body)]).toEqual([name, true]);
			if (!name.endsWith(".rels")) continue;
			const base = `/${name.replace(/_rels\/[^/]+$/, "")}`;
			for (const m of body.matchAll(/Target="([^"]+)"/g)) expect(Object.keys(p)).toContain(new URL(m[1]!, `http://x${base}`).pathname.slice(1));
		}
		expect(p["ppt/slides/slide2.xml"]).toContain("1E1E1E");
	});
	it("reads inline Markdown", () => {
		expect(inlineRuns("a **b *c*** [[n|x]] snake_case_word")).toEqual([{ text: "a " }, { bold: true, text: "b " }, { bold: true, italic: true, text: "c" }, { text: " " }, { text: "x" }, { text: " snake_case_word" }]);
		expect(inlineRuns("_a_ (*b*) [_c_](https://e.com) ~~d~~ ==*e*== 2*3*4")).toEqual([
			{ italic: true, text: "a" }, { text: " (" }, { italic: true, text: "b" }, { text: ") " }, { text: "_c_", href: "https://e.com" },
			{ text: " " }, { strike: true, text: "d" }, { text: " " }, { mark: true, italic: true, text: "e" }, { text: " 2*3*4" },
		]);
	});
});

it("finds linked files in text", () => {
	expect(linksInText("[[a b|c]] ![[p.pdf#page=2]] ![x](im%20g.png) [w](https://e.com) `[[no]]`")).toEqual(["a b", "p.pdf", "im g.png"]);
});

it("drops only the characters XML forbids", () => {
	expect(xml("a\u0000\u0008\u000b\u001f\ufffe\uffffb\t\n\r<&>\" \u05d0 😀")).toBe("ab\t\n\r&lt;&amp;&gt;&quot; \u05d0 😀");
});
