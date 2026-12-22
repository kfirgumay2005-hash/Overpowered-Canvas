/** Small helpers shared by feature modules. */
import { normalizePath, Notice, setIcon, setTooltip, type TFile } from "obsidian";
import { isEdge, isNode } from "../core/canvas-ui";
import type { ModuleContext } from "../core/module";
import { ReadOnlyExtraDataError } from "../data/access";
import { InvalidExtraDataError } from "../data/validate";
import type { CanvasEdgeLike, CanvasItemLike, CanvasLike, CanvasNodeLike, Point } from "../internals/types";
import type { CanvasFileData } from "../data/json-canvas";
import { logError } from "../core/log";
import { pagesHost } from "./pages/api";

export type NodeType = "text" | "file" | "link" | "group";

/** The JSON Canvas type of a live node, without serializing it. */
export function nodeType(node: CanvasNodeLike): NodeType {
	if (node.nodeEl.hasClass("canvas-node-group")) return "group";
	if ("url" in node) return "link";
	if ("filePath" in node) return "file";
	return "text";
}

/** Kinds drawn by us whose card is not a text box: no text alignment, direction, borders… */
const NOT_TEXT_BOXES: ReadonlySet<string> = new Set(["ink", "guide", "line"]);

/** A text or file card showing text (not an ink carrier, line or infinite line). */
export function isTextBox(ctx: ModuleContext<object>, node: CanvasNodeLike): boolean {
	const type = nodeType(node);
	return (type === "text" || type === "file") && !NOT_TEXT_BOXES.has(ctx.data.node(node).get().kind ?? "");
}

/** File types shown as a picture on a file card. */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"]);

/** A file card showing an image (JPG, PNG…). */
export function isImageCard(node: CanvasNodeLike): boolean {
	if (nodeType(node) !== "file") return false;
	const path = node.file?.path ?? node.filePath ?? "";
	return IMAGE_EXTENSIONS.has(path.slice(path.lastIndexOf(".") + 1).toLowerCase());
}

/**
 * A card whose text can be formatted (size, alignment, direction…): a text box showing a note,
 * not an image, a PDF or another file shown on a file card.
 */
export function hasFormattableText(ctx: ModuleContext<object>, node: CanvasNodeLike): boolean {
	if (!isTextBox(ctx, node)) return false;
	if (nodeType(node) !== "file") return true;
	const path = node.file?.path ?? node.filePath ?? "";
	return /\.md$/i.test(path);
}

/**
 * The cards of a selection whose text can be formatted, null when there are none. Everything
 * else selected (images, arrows, groups, ink) is left out: a mixed selection still gets the text
 * options, and they act on its text cards only.
 */
export function textCardsIn(ctx: ModuleContext<object>, selection: CanvasItemLike[]): CanvasNodeLike[] | null {
	const cards = selection.filter(isNode).filter((n) => hasFormattableText(ctx, n));
	return cards.length ? cards : null;
}

export function selectedNodes(canvas: CanvasLike): CanvasNodeLike[] {
	return [...canvas.selection].filter(isNode);
}

export function selectedEdges(canvas: CanvasLike): CanvasEdgeLike[] {
	return [...canvas.selection].filter(isEdge);
}

export function onlyNodes(selection: CanvasItemLike[]): CanvasNodeLike[] | null {
	return selection.length > 0 && selection.every(isNode) ? (selection) : null;
}

export function onlyEdges(selection: CanvasItemLike[]): CanvasEdgeLike[] | null {
	return selection.length > 0 && selection.every(isEdge) ? (selection) : null;
}

/** The value shared by all items, or undefined when they differ. */
export function common<T, V>(items: T[], get: (item: T) => V): V | undefined {
	if (items.length === 0) return undefined;
	const first = get(items[0]!);
	return items.every((i) => get(i) === first) ? first : undefined;
}

/**
 * Runs a mutation as one undo step and reports failures instead of throwing into UI handlers.
 * Returns false when the mutation failed (and was rolled back).
 */
export function mutate(ctx: ModuleContext<object>, canvas: CanvasLike, fn: () => void): boolean {
	if (canvas.readonly) return false;
	try {
		ctx.history.transaction(canvas, fn);
		return true;
	} catch (error) {
		if (!(error instanceof ReadOnlyExtraDataError)) {
			logError(`[overpowered-canvas] ${ctx.moduleId}: change failed and was undone`, error);
			if (error instanceof InvalidExtraDataError) new Notice(ctx.t("common.invalidData"));
		}
		return false;
	}
}

/**
 * Makes badges on a card's edge pressable. While the pointer is over a card, the core lays resize
 * strips along its edges in a layer above every card, so a press on a badge there lands on the strip.
 * Returns the cleanup.
 */
export function pressThrough(canvas: CanvasLike, selector: string): () => void {
	const root = canvas.wrapperEl;
	const under = (evt: MouseEvent): Element | undefined => {
		if (!(evt.target as Element | null)?.closest(".canvas-node-interaction-layer")) return undefined;
		return root.doc.elementsFromPoint(evt.clientX, evt.clientY).find((el) => el.closest(selector));
	};
	let pressed = false;
	const down = (evt: PointerEvent) => {
		pressed = evt.button === 0 && !!under(evt);
		if (pressed) evt.stopImmediatePropagation();
	};
	const click = (evt: MouseEvent) => {
		const el = pressed ? under(evt) : undefined;
		pressed = false;
		if (!el) return;
		evt.stopImmediatePropagation();
		el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: evt.clientX, clientY: evt.clientY }));
	};
	const swallow = (evt: MouseEvent) => under(evt) && evt.stopImmediatePropagation();
	root.addEventListener("pointerdown", down, true);
	root.addEventListener("click", click, true);
	root.addEventListener("dblclick", swallow, true);
	return () => {
		root.removeEventListener("pointerdown", down, true);
		root.removeEventListener("click", click, true);
		root.removeEventListener("dblclick", swallow, true);
	};
}

/** Text direction that applies to a canvas (its wrapper inherits Obsidian's UI direction). */
export function canvasDirection(canvas: CanvasLike): "ltr" | "rtl" {
	return getComputedStyle(canvas.wrapperEl).direction === "rtl" ? "rtl" : "ltr";
}

/** Drawing order as rendered (layers move it far from the core's own zIndex). */
export function renderedZ(node: CanvasNodeLike): number {
	const rendered = Number.parseInt(node.nodeEl.style.zIndex, 10);
	return Number.isFinite(rendered) ? rendered : node.zIndex;
}

/** Not on the board right now: on a hidden layer (Layers) or on another page (Pages). */
export function isHiddenNode(node: CanvasNodeLike): boolean {
	return node.nodeEl.hasClass("opc-layer-hidden") || node.nodeEl.hasClass("opc-page-hidden");
}

/** Every class that takes a card or an arrow off the board (layers, pages, folded groups and branches). */
export const OFF_BOARD_CLASSES = ["opc-layer-hidden", "opc-page-hidden", "opc-hidden-by-collapse", "opc-hidden-by-branch", "opc-filter-hidden"] as const;

function offBoard(el: Element | undefined | null): boolean {
	if (!el) return false;
	const list = el.classList;
	return OFF_BOARD_CLASSES.some((c) => list.contains(c));
}

/**
 * Not drawn right now for any reason: another page, a hidden layer, inside a folded group or a
 * folded branch. Anything that paints the board by itself (the far-zoom renderer, exports)
 * must skip these, or it shows "ghosts" of cards and arrows the DOM hides.
 */
export function isOffBoard(node: CanvasNodeLike): boolean {
	return offBoard(node.nodeEl);
}

/** An arrow that is not drawn: hidden itself, or one of its ends is off the board. */
export function isEdgeOffBoard(edge: { lineGroupEl?: Element; from?: { node?: CanvasNodeLike }; to?: { node?: CanvasNodeLike } }): boolean {
	const a = edge.from?.node;
	const b = edge.to?.node;
	return offBoard(edge.lineGroupEl) || !a || !b || isOffBoard(a) || isOffBoard(b);
}

export function randomId(length = 16): string {
	const bytes = new Uint8Array(length / 2);
	crypto.getRandomValues(bytes);
	return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const activeTools = new WeakMap<CanvasLike, { id: string; stop: () => void }>();

/**
 * Canvas tools that take over the pointer (drawing, lasso, highlighter) are exclusive: starting
 * one ends the one that was on, so switching tools always works.
 */
export function claimTool(canvas: CanvasLike, id: string, stop: () => void): void {
	const current = activeTools.get(canvas);
	activeTools.delete(canvas);
	if (current && current.id !== id) current.stop();
	activeTools.set(canvas, { id, stop });
}

/** The tool `id` ended on this canvas. */
export function releaseTool(canvas: CanvasLike, id: string): void {
	if (activeTools.get(canvas)?.id === id) activeTools.delete(canvas);
}

/** A tool that has the pointer now, if any. */
export const activeTool = (canvas: CanvasLike): string | undefined => activeTools.get(canvas)?.id;

/**
 * Calls back after the user drew an edge or moved one of its ends: the edge, the end that was dropped
 * on a card, and where. Runs once the core has finished connecting, within its undo step.
 */
export function onEdgeDropped(canvas: CanvasLike, cb: (edge: CanvasEdgeLike, end: "from" | "to", pos: Point) => void): () => void {
	let before: Set<CanvasEdgeLike> | null = null;
	let dragged: CanvasEdgeLike | null = null;
	const onDown = (evt: PointerEvent) => {
		const target = evt.target as Element | null;
		if (!target || canvas.readonly) return;
		if (target.closest(".canvas-node-connection-point")) {
			before = new Set(canvas.edges.values());
			dragged = null;
		} else if (target.closest(".canvas-edges g")) {
			const g = target.closest("g");
			dragged = [...canvas.edges.values()].find((e) => e.lineGroupEl === g) ?? null;
			before = dragged ? new Set(canvas.edges.values()) : null;
		}
	};
	const settle = (known: Set<CanvasEdgeLike>, old: CanvasEdgeLike | null, pos: Point) => {
		const edge = old && canvas.edges.has(old.id) ? old : [...canvas.edges.values()].find((e) => !known.has(e));
		if (!edge) return;
		const target = canvas
			.getIntersectingNodes({ minX: pos.x, minY: pos.y, maxX: pos.x, maxY: pos.y })
			.filter((n) => nodeType(n) !== "group" || n === edge.to.node || n === edge.from.node)
			.find((n) => n === edge.to.node || n === edge.from.node);
		if (target) cb(edge, edge.to.node === target ? "to" : "from", pos);
	};
	const onUp = (evt: PointerEvent) => {
		if (!before) return;
		const known = before;
		const old = dragged;
		before = null;
		dragged = null;
		// One of our tools took the press: nothing of the core's was dropped.
		if (activeTool(canvas)) return;
		const pos = canvas.posFromEvt(evt);
		// Let the core finish connecting first.
		window.setTimeout(() => settle(known, old, pos));
	};
	const win = canvas.wrapperEl.win;
	canvas.wrapperEl.addEventListener("pointerdown", onDown, true);
	win.addEventListener("pointerup", onUp, true);
	return () => {
		canvas.wrapperEl.removeEventListener("pointerdown", onDown, true);
		win.removeEventListener("pointerup", onUp, true);
	};
}

/** Pointer capture that tolerates pointers the browser no longer tracks (synthetic or ended). */
export function capturePointer(el: Element, pointerId: number): void {
	try {
		el.setPointerCapture(pointerId);
	} catch {
		// The gesture still works without capture while the pointer stays over the element.
	}
}

/** Glides the view so `node` is in the middle of the screen, keeping the zoom. */
export function centerOn(canvas: CanvasLike, node: CanvasNodeLike): void {
	canvas.tx = node.x + node.width / 2;
	canvas.ty = node.y + node.height / 2;
	canvas.zoomCenter = null;
	canvas.markViewportChanged();
}

/** A command that acts on the active canvas; offered only when `can` says so. Changing ones pass `writable`. */
export function canvasCommand(ctx: ModuleContext<object>, spec: { id: string; name: string; icon: string; writable?: boolean; can?: (canvas: CanvasLike) => boolean }, run: (canvas: CanvasLike) => void): void {
	ctx.addCommand({
		id: spec.id,
		name: spec.name,
		icon: spec.icon,
		checkCallback: (checking) => {
			const canvas = ctx.activeCanvas();
			if (!canvas || (spec.writable && canvas.readonly) || (spec.can && !spec.can(canvas))) return false;
			if (!checking) run(canvas);
			return true;
		},
	});
}

/** A button in the board's side bar. Returns what removes it. */
export function sideButton(canvas: CanvasLike, cls: string, icon: string, label: string, onClick: (el: HTMLElement) => void): () => void {
	const group = canvas.canvasControlsEl.createDiv({ cls: `canvas-control-group mod-raised ${cls}` });
	const item = group.createDiv({ cls: "canvas-control-item", attr: { "aria-label": label } });
	setIcon(item, icon);
	setTooltip(item, label, { placement: "left" });
	item.addEventListener("click", () => onClick(item));
	return () => group.remove();
}

/** Opens a canvas file (or shows the tab it is open in) and returns its live canvas. */
export async function openCanvas(ctx: ModuleContext<object>, file: TFile, newTab = false): Promise<CanvasLike | null> {
	const { workspace } = ctx.app;
	const find = () => ctx.canvases().find((c) => c.view.file?.path === file.path) ?? null;
	const open = find();
	if (open) {
		workspace.setActiveLeaf(open.view.leaf, { focus: true });
		return open;
	}
	await workspace.getLeaf(newTab ? "tab" : false).openFile(file);
	for (let i = 0; i < 20; i++) {
		const canvas = find();
		if (canvas?.nodes.size) return canvas;
		await new Promise((r) => window.setTimeout(r, 50));
	}
	return find();
}

/** Selects a card and brings it into view, on whatever page it is. */
export function goToCard(canvas: CanvasLike, id: string): void {
	const node = canvas.nodes.get(id);
	if (!node) return;
	pagesHost.api?.reveal(canvas, node);
	canvas.selectOnly(node);
	centerOn(canvas, node);
}

/** Writes a new canvas file beside `near` (a path inside the folder to use) under a free name. */
export async function createCanvasFile(ctx: ModuleContext<object>, folder: string, name: string, data: Pick<CanvasFileData, "nodes" | "edges">): Promise<TFile> {
	const clean = name.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim() || "canvas";
	let path = normalizePath(`${folder}/${clean}.canvas`);
	for (let i = 2; ctx.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder}/${clean} ${i}.canvas`);
	return ctx.app.vault.create(path, JSON.stringify(data, null, "\t"));
}
