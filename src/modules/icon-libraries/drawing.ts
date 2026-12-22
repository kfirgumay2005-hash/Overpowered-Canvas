/**
 * Icons drawn as part of the page instead of as pictures. Every time a card is pressed the board is
 * painted again, and the browser then leaves all pictures out for a frame or more: the symbols of a
 * circuit blinked. Shapes in the page are painted together with everything else.
 */
import type { App, TFile } from "obsidian";
import type { CanvasNodeLike } from "../../internals/types";

const SHAPES = new Set(["svg", "g", "path", "rect", "circle", "ellipse", "line", "polyline", "polygon", "text", "tspan"]);
/** Larger drawings stay pictures. */
const MAX_SIZE = 300_000;
const MAX_KEPT = 300;
const DRAWN = "opc-icon-drawn";
const CLS = "opc-icon-drawing";

/** The drawing in an SVG file, when it is only shapes and text. */
export function readDrawing(text: string): SVGSVGElement | null {
	if (text.length > MAX_SIZE) return null;
	const root = new DOMParser().parseFromString(text, "image/svg+xml").documentElement;
	const all = [root, ...Array.from(root.querySelectorAll("*"))];
	if (root.localName !== "svg" || !root.hasAttribute("viewBox") || !all.every((el) => SHAPES.has(el.localName))) return null;
	for (const el of all) for (const { name } of Array.from(el.attributes)) if (/^on|href$/i.test(name) || name === "id") el.removeAttribute(name);
	root.removeAttribute("width");
	root.removeAttribute("height");
	root.setAttribute("class", CLS);
	return root as unknown as SVGSVGElement;
}

export class Drawings {
	private readonly known = new Map<string, SVGSVGElement | null>();

	constructor(private readonly app: App) {}

	/** Shows the card's file as a drawing. What it showed before stays until the new one is there. */
	show(node: CanvasNodeLike): void {
		const { file } = node;
		if (!file || !node.containerEl) return;
		const key = `${file.path}|${file.stat.mtime}`;
		if (this.shown(node)?.dataset.of === key) return;
		if (this.known.has(key)) return this.put(node, key);
		void this.read(file, key).then(() => {
			if (node.file === file && node.canvas.nodes.get(node.id) === node && node.nodeEl.hasClass(WANTED)) this.put(node, key);
		});
		node.nodeEl.addClass(WANTED);
	}

	hide(node: CanvasNodeLike): void {
		this.shown(node)?.remove();
		node.nodeEl.removeClasses([DRAWN, WANTED]);
	}

	private shown(node: CanvasNodeLike): SVGSVGElement | null {
		return node.containerEl?.querySelector<SVGSVGElement>(`:scope > .${CLS}`) ?? null;
	}

	private async read(file: TFile, key: string): Promise<void> {
		let drawing: SVGSVGElement | null = null;
		try {
			drawing = readDrawing(await this.app.vault.cachedRead(file));
		} catch {
			// Gone meanwhile: the card says so itself.
		}
		if (this.known.size >= MAX_KEPT) this.known.delete(this.known.keys().next().value!);
		this.known.set(key, drawing);
	}

	private put(node: CanvasNodeLike, key: string): void {
		const drawing = this.known.get(key);
		this.shown(node)?.remove();
		node.nodeEl.addClass(WANTED);
		node.nodeEl.toggleClass(DRAWN, !!drawing);
		if (!drawing) return;
		const el = node.nodeEl.doc.importNode(drawing, true);
		el.dataset.of = key;
		node.containerEl!.prepend(el);
	}
}

/** On cards whose drawing is shown or on its way. */
const WANTED = "opc-icon-inline";
