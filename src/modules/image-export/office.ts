/**
 * Word and PowerPoint files (Office Open XML), written by hand: a handful of XML parts in a ZIP.
 * The Word file is the board's outline as running text after a picture of the board; the
 * PowerPoint file has one picture per slide, with the cards' text as its description. Pure.
 */
import { zip, type ZipEntry } from "./zip";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG = "http://schemas.openxmlformats.org/package/2006";
const DRAW = "http://schemas.openxmlformats.org/drawingml/2006";

/** Escaped, without the control characters XML 1.0 forbids. */
export const xml = (s: string) =>
	s.replace(/[^\P{Cc}\t\n\r]|[\ufffe\uffff]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface Picture {
	png: Uint8Array;
	width: number;
	height: number;
}

const rels = (items: [id: string, type: string, target: string][]) =>
	`${HEAD}<Relationships xmlns="${PKG}/relationships">${items.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${xml(target)}"${type === "hyperlink" ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

const types = (overrides: [part: string, type: string][]) =>
	`${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${overrides.map(([p, t]) => `<Override PartName="${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join("")}</Types>`;

// ---------- Word ----------

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
const LETTER = /\p{L}/u;
/** The first letter decides, as the board does for its paragraphs. */
export const isRtlText = (s: string) => {
	const first = [...s].find((c) => LETTER.test(c));
	return !!first && RTL.test(first);
};

interface Run {
	text: string;
	bold?: boolean;
	italic?: boolean;
	strike?: boolean;
	code?: boolean;
	mark?: boolean;
	href?: string;
}

// No lookbehind (older iOS can't read it): italics take the character before them along, and come last.
const INLINE = /(\*\*|__)(?=\S)([\s\S]+?)\1(?!\*)|~~([\s\S]+?)~~|==([\s\S]+?)==|`([^`]+)`|!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|!?\[([^\]]*)\]\((\S+?)\)|(^|[^\w*])([*_])(?=\S)([^*_]+?)\11(?![\w*])/;

/** Inline Markdown → runs of text with their look. */
export function inlineRuns(text: string, look: Omit<Run, "text"> = {}): Run[] {
	const out: Run[] = [];
	let rest = text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "").replace(/%%[\s\S]*?%%/g, "");
	for (let m = INLINE.exec(rest); m; m = INLINE.exec(rest)) {
		const before = rest.slice(0, m.index) + (m[10] ?? "");
		if (before) out.push({ ...look, text: before });
		if (m[2] !== undefined) out.push(...inlineRuns(m[2], { ...look, bold: true }));
		else if (m[3] !== undefined) out.push(...inlineRuns(m[3], { ...look, strike: true }));
		else if (m[4] !== undefined) out.push(...inlineRuns(m[4], { ...look, mark: true }));
		else if (m[5] !== undefined) out.push({ ...look, code: true, text: m[5] });
		else if (m[6] !== undefined) out.push({ ...look, text: m[7] ?? m[6] });
		else if (m[12] !== undefined) out.push(...inlineRuns(m[12], { ...look, italic: true }));
		else out.push({ ...look, text: m[8] || m[9]!, ...(/^https?:/i.test(m[9]!) ? { href: m[9]! } : {}) });
		rest = rest.slice(m.index + m[0].length);
	}
	if (rest) out.push({ ...look, text: rest });
	return out;
}

function pictureXml(id: number, rid: string, p: Picture, maxW: number, maxH: number): string {
	const k = Math.min(1, maxW / (p.width * 9525), maxH / (p.height * 9525));
	const cx = Math.round(p.width * 9525 * k);
	const cy = Math.round(p.height * 9525 * k);
	return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Canvas"/><a:graphic xmlns:a="${DRAW}/main"><a:graphicData uri="${DRAW}/picture"><pic:pic xmlns:pic="${DRAW}/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="canvas.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

/** A Word document: the title, the board's picture (if any), then the Markdown as text. */
export function docx(title: string, markdown: string, picture: Picture | null): Uint8Array<ArrayBuffer> {
	const links: [string, string, string][] = [];
	const run = (r: Run) => {
		const props = `${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ""}${r.bold ? "<w:b/><w:bCs/>" : ""}${r.italic ? "<w:i/><w:iCs/>" : ""}${r.strike ? "<w:strike/>" : ""}${r.href ? '<w:color w:val="0563C1"/>' : ""}${r.mark ? '<w:highlight w:val="yellow"/>' : ""}${r.href ? '<w:u w:val="single"/>' : ""}${isRtlText(r.text) ? "<w:rtl/>" : ""}`;
		const body = `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}${r.text.split("\n").map((l) => `<w:t xml:space="preserve">${xml(l)}</w:t>`).join("<w:br/>")}</w:r>`;
		if (!r.href) return body;
		const id = `rIdL${links.length + 1}`;
		links.push([id, "hyperlink", r.href]);
		return `<w:hyperlink r:id="${id}">${body}</w:hyperlink>`;
	};
	const para = (text: string, props = "") => {
		// The order of these elements is fixed by the format: style, list, direction.
		const dir = isRtlText(text.replace(/[*_`~=[\]()]/g, "")) ? "<w:bidi/>" : "";
		return `<w:p>${props || dir ? `<w:pPr>${props}${dir}</w:pPr>` : ""}${inlineRuns(text).map(run).join("")}</w:p>`;
	};
	const body: string[] = [para(title, '<w:pStyle w:val="Title"/>')];
	if (picture) body.push(pictureXml(1, "rIdPic", picture, 5_730_000, 7_500_000));
	let fence: string | null = null;
	const indents: number[] = [];
	for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
		const f = /^\s*(`{3,}|~{3,})/.exec(line);
		if (f && (!fence || f[1]!.startsWith(fence))) {
			fence = fence ? null : f[1]!;
			continue;
		}
		if (fence) {
			body.push(`<w:p>${run({ text: line, code: true })}</w:p>`);
			continue;
		}
		if (!line.trim()) continue;
		const h = /^ {0,3}(#{1,6})\s+(.*)$/.exec(line);
		if (h) {
			indents.length = 0;
			body.push(para(h[2]!, `<w:pStyle w:val="Heading${h[1]!.length}"/>`));
			continue;
		}
		const b = /^([ \t]*)([-+*]|\d{1,9}[.)])[ \t]+(.*)$/.exec(line);
		if (b) {
			const at = b[1]!.replace(/\t/g, "    ").length;
			while (indents.length && indents[indents.length - 1]! >= at) indents.pop();
			const level = Math.min(8, indents.length);
			indents.push(at);
			const text = b[3]!.replace(/^\[( |.)\][ \t]+/, (_m, c: string) => (c === " " ? "☐ " : "☑ "));
			body.push(para(text, `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr>`));
			continue;
		}
		body.push(para(line.trim()));
	}
	const heading = (n: number) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="${280 - n * 20}" w:after="80"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${40 - n * 3}"/><w:szCs w:val="${40 - n * 3}"/></w:rPr></w:style>`;
	const W = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"`;
	const entries: ZipEntry[] = [
		{ path: "[Content_Types].xml", data: types([["/word/document.xml", "wordprocessingml.document.main"], ["/word/styles.xml", "wordprocessingml.styles"], ["/word/numbering.xml", "wordprocessingml.numbering"]]) },
		{ path: "_rels/.rels", data: rels([["rId1", "officeDocument", "word/document.xml"]]) },
		{ path: "word/document.xml", data: `${HEAD}<w:document ${W} xmlns:r="${REL}" xmlns:wp="${DRAW}/wordprocessingDrawing"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>` },
		{ path: "word/styles.xml", data: `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:bCs/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>${[1, 2, 3, 4, 5, 6].map(heading).join("")}</w:styles>` },
		{ path: "word/numbering.xml", data: `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${n % 2 ? "◦" : "•"}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(n + 1) * 420}" w:hanging="300"/></w:pPr></w:lvl>`).join("")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>` },
		{ path: "word/_rels/document.xml.rels", data: rels([["rId1", "styles", "styles.xml"], ["rId2", "numbering", "numbering.xml"], ...(picture ? [["rIdPic", "image", "media/canvas.png"] as [string, string, string]] : []), ...links]) },
	];
	if (picture) entries.push({ path: "word/media/canvas.png", data: picture.png });
	return zip(entries);
}

// ---------- PowerPoint ----------

export interface Slide extends Picture {
	name: string;
	/** What the picture says, for screen readers and search. */
	text: string;
}

const SLIDE_W = 12_192_000;
const SLIDE_H = 6_858_000;
const TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const P = `xmlns:a="${DRAW}/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;

/** A widescreen presentation: each picture as large as fits, centered on its slide. */
export function pptx(slides: readonly Slide[], background: string): Uint8Array<ArrayBuffer> {
	const color = /^#?([0-9a-f]{6})$/i.exec(background)?.[1]?.toUpperCase() ?? "FFFFFF";
	const slideXml = (s: Slide) => {
		const k = Math.min(SLIDE_W / s.width, SLIDE_H / s.height);
		const cx = Math.round(s.width * k);
		const cy = Math.round(s.height * k);
		return `${HEAD}<p:sld ${P}><p:cSld name="${xml(s.name)}"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}<p:pic><p:nvPicPr><p:cNvPr id="2" name="${xml(s.name)}" descr="${xml(s.text.slice(0, 4000))}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${Math.round((SLIDE_W - cx) / 2)}" y="${Math.round((SLIDE_H - cy) / 2)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
	};
	const sys = (name: string, val: string) => `<a:${name}><a:srgbClr val="${val}"/></a:${name}>`;
	const font = (name: string) => `<a:${name}><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`;
	const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
	const theme = `${HEAD}<a:theme xmlns:a="${DRAW}/main" name="Canvas"><a:themeElements><a:clrScheme name="Canvas">${sys("dk1", "000000")}${sys("lt1", "FFFFFF")}${sys("dk2", "44546A")}${sys("lt2", "E7E6E6")}${sys("accent1", "4472C4")}${sys("accent2", "ED7D31")}${sys("accent3", "A5A5A5")}${sys("accent4", "FFC000")}${sys("accent5", "5B9BD5")}${sys("accent6", "70AD47")}${sys("hlink", "0563C1")}${sys("folHlink", "954F72")}</a:clrScheme><a:fontScheme name="Canvas">${font("majorFont")}${font("minorFont")}</a:fontScheme><a:fmtScheme name="Canvas"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fill}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${"<a:effectStyle><a:effectLst/></a:effectStyle>".repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
	const entries: ZipEntry[] = [
		{ path: "[Content_Types].xml", data: types([["/ppt/presentation.xml", "presentationml.presentation.main"], ["/ppt/slideMasters/slideMaster1.xml", "presentationml.slideMaster"], ["/ppt/slideLayouts/slideLayout1.xml", "presentationml.slideLayout"], ["/ppt/theme/theme1.xml", "theme"], ...slides.map((_, i) => [`/ppt/slides/slide${i + 1}.xml`, "presentationml.slide"] as [string, string])]) },
		{ path: "_rels/.rels", data: rels([["rId1", "officeDocument", "ppt/presentation.xml"]]) },
		{ path: "ppt/presentation.xml", data: `${HEAD}<p:presentation ${P}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${SLIDE_W}" cy="${SLIDE_H}"/><p:notesSz cx="${SLIDE_H}" cy="9144000"/></p:presentation>` },
		{ path: "ppt/_rels/presentation.xml.rels", data: rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ...slides.map((_, i) => [`rId${i + 2}`, "slide", `slides/slide${i + 1}.xml`] as [string, string, string]), [`rId${slides.length + 2}`, "theme", "theme/theme1.xml"]]) },
		{ path: "ppt/theme/theme1.xml", data: theme },
		{ path: "ppt/slideMasters/slideMaster1.xml", data: `${HEAD}<p:sldMaster ${P}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>` },
		{ path: "ppt/slideMasters/_rels/slideMaster1.xml.rels", data: rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "theme", "../theme/theme1.xml"]]) },
		{ path: "ppt/slideLayouts/slideLayout1.xml", data: `${HEAD}<p:sldLayout ${P} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>` },
		{ path: "ppt/slideLayouts/_rels/slideLayout1.xml.rels", data: rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]) },
	];
	slides.forEach((s, i) => {
		entries.push({ path: `ppt/slides/slide${i + 1}.xml`, data: slideXml(s) });
		entries.push({ path: `ppt/slides/_rels/slide${i + 1}.xml.rels`, data: rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "image", `../media/slide${i + 1}.png`]]) });
		entries.push({ path: `ppt/media/slide${i + 1}.png`, data: s.png });
	});
	return zip(entries);
}
