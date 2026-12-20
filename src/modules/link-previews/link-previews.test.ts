import { expect, it } from "vitest";
import { decodeEntities, hostOf, readPreview } from "./logic";

it("reads a page's own description of itself", () => {
	const html = `<head><title>Fallback</title><meta content="A &amp; B" property="og:title"><meta name='description' content='It&#39;s short'><meta property="og:image" content="/pic.png"></head>`;
	expect(readPreview(html, "https://www.example.com/a/b")).toMatchObject({ title: "A & B", description: "It's short", image: "https://www.example.com/pic.png" });
});
it("falls back to the title, and to nothing", () => {
	expect(readPreview("<title> Hi </title>", "https://e.com")?.title).toBe("Hi");
	expect(readPreview("<p>nothing</p>", "https://e.com")).toBeNull();
});
it("never takes a picture from an unsafe address", () => {
	expect(readPreview(`<title>x</title><meta property="og:image" content="javascript:alert(1)">`, "https://e.com")?.image).toBeUndefined();
});
it("small helpers", () => {
	expect(decodeEntities("&lt;b&gt; &#x41;&unknown;")).toBe("<b> A&unknown;");
	expect(hostOf("https://www.example.com/x")).toBe("example.com");
});
