import { Notice, TFile, normalizePath } from "obsidian";
import { defineModule } from "../../core/module";
import type { CanvasEdgeData, CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type OpcEdge, type OpcNode } from "../../data/schema";
import type { CanvasEdgeLike, CanvasItemLike, CanvasLike, CanvasNodeLike } from "../../internals/types";
import { ChoiceModal } from "../../ui/choice-modal";
import { canvasCommand, canvasDirection, isTextBox, mutate, nodeType, onlyNodes, randomId, selectedEdges, selectedNodes } from "../shared";
import { bestSplit, inReadingOrder, mergeTexts, noteName, splitText, type SplitMode } from "./logic";

const MODES: SplitMode[] = ["headings", "list", "paragraphs"];
const ICONS: Record<SplitMode, string> = { headings: "heading", list: "list", paragraphs: "pilcrow" };
const GAP = 20;
/** What of a card's own data is its look (the format brush copies it). */
const LOOK = ["shape", "border", "align", "valign", "font", "fontSize", "fill", "stroke", "strokeWidth", "opacity", "styles", "effect", "effectColors", "symbolColors"] as const;
const EDGE_LOOK = ["path", "arrows", "route", "styles", "flow", "flowColors"] as const;
/** Kinds that are only another look of a text card. */
const LOOK_KINDS: ReadonlySet<string | undefined> = new Set([undefined, "shape", "sticky"]);

interface Copied {
	node?: { color: string; width: number; height: number; text: boolean; kind: OpcNode["kind"]; look: Partial<OpcNode> };
	edge?: { color: string; look: Partial<OpcEdge> };
}

/** Split a card, merge cards, turn cards into notes, and a brush that copies a card's look. */
export const cardToolsModule = defineModule({
	id: "card-tools",
	name: "cardTools.name",
	description: "cardTools.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: {},

	enable(ctx) {
		const { t } = ctx;
		const textCard = (n: CanvasNodeLike) => nodeType(n) === "text" && isTextBox(ctx, n) && !n.id.includes("~") && !!n.text?.trim();
		const textCards = (canvas: CanvasLike) => selectedNodes(canvas).filter(textCard);
		const selectAll = (canvas: CanvasLike, ids: string[]) => {
			canvas.deselectAll();
			canvas.selectAll(new Set(ids.map((id) => canvas.nodes.get(id)).filter((n) => !!n)));
		};

		// ---------- split ----------
		const split = (canvas: CanvasLike, node: CanvasNodeLike, mode: SplitMode) => {
			const parts = splitText(node.text ?? "", mode);
			if (parts.length < 2) return void new Notice(t("cardTools.split.nothing"));
			const ids = parts.map((_, i) => (i ? randomId() : node.id));
			const done = mutate(ctx, canvas, () => {
				const data = node.getData();
				const { children: _children, ...own } = (data[SCHEMA_KEY] ?? {}) as Record<string, unknown>;
				// Comments, a task and the like stay on the first card only.
				const look = Object.fromEntries(Object.entries(own).filter(([k]) => (LOOK as readonly string[]).includes(k) || k === "kind" || k === "page" || k === "layer"));
				const height = Math.max(60, Math.min(data.height, Math.round(data.height / Math.min(parts.length, 3))));
				const out = canvas.getEdgesForNode(node).map((e) => e.getData());
				// The new cards go below the first one; what the card was linked to from stays, and the
				// same parent is linked to each new card.
				let y = data.y + height + GAP;
				const nodes: CanvasNodeData[] = parts.slice(1).map((text, i) => {
					const made: CanvasNodeData = { id: ids[i + 1]!, type: "text", text, x: data.x, y, width: data.width, height, ...(data.color ? { color: data.color } : {}), ...(Object.keys(look).length ? { [SCHEMA_KEY]: look } : {}) };
					y += height + GAP;
					return made;
				});
				const parents = out.filter((e) => e.toNode === node.id && e.fromNode !== node.id);
				const edges: CanvasEdgeData[] = nodes.flatMap((n) => parents.map((e) => ({ ...e, id: randomId(), toNode: n.id })));
				node.setData({ ...data, text: parts[0]! });
				if (height !== data.height) node.resize({ width: data.width, height });
				canvas.importData({ nodes, edges }, false);
			});
			if (!done) return;
			selectAll(canvas, ids);
			ctx.events.emit("card-split", canvas, ids.length);
		};
		const askSplit = (canvas: CanvasLike) => {
			const node = textCards(canvas)[0];
			if (!node) return;
			const best = bestSplit(node.text ?? "");
			const ways = MODES.map((m) => ({ m, n: splitText(node.text ?? "", m).length })).filter((w) => w.n > 1);
			if (!best) return void new Notice(t("cardTools.split.nothing"));
			if (ways.length === 1) return split(canvas, node, best);
			new ChoiceModal(ctx.app, t("cardTools.split.how"), ways.map(({ m, n }) => ({ id: m, icon: ICONS[m], label: t(`cardTools.split.${m}`, { count: n }) })), (id) => split(canvas, node, id as SplitMode)).open();
		};

		// ---------- merge ----------
		const merge = (canvas: CanvasLike) => {
			const cards = inReadingOrder(textCards(canvas), canvasDirection(canvas) === "rtl");
			if (cards.length < 2) return;
			const first = cards[0]!;
			const gone = new Set(cards.slice(1).map((c) => c.id));
			const done = mutate(ctx, canvas, () => {
				const data = first.getData();
				const merged = new Set([first.id, ...gone]);
				const edges = [...canvas.edges.values()];
				const have = new Set(edges.map((e) => `${e.from.node.id}>${e.to.node.id}`));
				const moved: CanvasEdgeData[] = [];
				for (const e of edges) {
					if (!gone.has(e.from.node.id) && !gone.has(e.to.node.id)) continue;
					const d = e.getData();
					const next = { ...d, id: randomId(), fromNode: gone.has(d.fromNode) ? first.id : d.fromNode, toNode: gone.has(d.toNode) ? first.id : d.toNode };
					const key = `${next.fromNode}>${next.toNode}`;
					// Edges between the merged cards go; two edges to the same card become one.
					if ((merged.has(next.fromNode) && merged.has(next.toNode)) || (have.has(key) && !d.label)) continue;
					have.add(key);
					moved.push(next);
				}
				for (const id of gone) {
					const n = canvas.nodes.get(id);
					if (n) canvas.removeNode(n);
				}
				for (const e of [...canvas.edges.values()]) if (gone.has(e.from.node.id) || gone.has(e.to.node.id)) canvas.removeEdge(e);
				first.setData({ ...data, text: mergeTexts(cards.map((c) => c.text ?? "")) });
				const height = Math.min(1200, cards.reduce((h, c) => h + c.height, 0));
				if (height > first.height) first.resize({ width: first.width, height });
				if (moved.length) canvas.importData({ nodes: [], edges: moved }, false);
			});
			if (!done) return;
			canvas.selectOnly(first);
			ctx.events.emit("cards-merged", canvas, first, cards.length);
		};

		// ---------- to notes ----------
		const toNotes = async (canvas: CanvasLike) => {
			const cards = textCards(canvas);
			if (!cards.length) return;
			const source = canvas.view.file?.path ?? "";
			const folder = ctx.app.fileManager.getNewFileParent(source).path;
			const made = new Map<string, TFile>();
			try {
				for (const card of cards) {
					const name = noteName(card.text ?? "") || t("cardTools.notes.untitled");
					let path = normalizePath(`${folder}/${name}.md`);
					for (let i = 2; ctx.app.vault.getAbstractFileByPath(path); i++) path = normalizePath(`${folder}/${name} ${i}.md`);
					made.set(card.id, await ctx.app.vault.create(path, card.text ?? ""));
				}
			} catch (error) {
				new Notice(t("cardTools.notes.failed", { error: String(error) }));
			}
			if (!made.size) return;
			// The card keeps its id, place, color, look and edges: only what it shows changes.
			const done = mutate(ctx, canvas, () => {
				for (const [id, file] of made) {
					const node = canvas.nodes.get(id);
					if (!node) continue;
					const { text: _text, ...data } = node.getData();
					const edges = canvas.getEdgesForNode(node).map((e) => e.getData());
					canvas.removeNode(node);
					for (const e of edges) {
						const live = canvas.edges.get(e.id);
						if (live) canvas.removeEdge(live);
					}
					canvas.importData({ nodes: [{ ...data, type: "file", file: file.path }], edges }, false);
				}
			});
			if (!done) return;
			selectAll(canvas, [...made.keys()]);
			new Notice(t("cardTools.notes.done", { count: made.size }));
			ctx.events.emit("cards-to-notes", canvas, [...made.values()]);
		};

		// ---------- format brush ----------
		let copied: Copied | null = null;
		const pick = <T extends object>(from: T, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, (from as Record<string, unknown>)[k]])) as Partial<T>;
		const copyLook = (canvas: CanvasLike) => {
			const node = selectedNodes(canvas)[0];
			const edge = selectedEdges(canvas)[0];
			if (!node && !edge) return;
			copied = {
				...(node ? { node: { color: node.color, width: node.width, height: node.height, text: nodeType(node) === "text", kind: ctx.data.node(node).get().kind, look: structuredClone(pick(ctx.data.node(node).get(), LOOK)) } } : {}),
				...(edge ? { edge: { color: edge.color, look: structuredClone(pick(ctx.data.edge(edge).get(), EDGE_LOOK)) } } : {}),
			};
			new Notice(t("cardTools.brush.copied"));
		};
		const applyLook = (canvas: CanvasLike, items: { nodes: CanvasNodeLike[]; edges: CanvasEdgeLike[] }, withSize: boolean) => {
			const from = copied;
			if (!from) return void new Notice(t("cardTools.brush.empty"));
			const done = mutate(ctx, canvas, () => {
				for (const n of from.node ? items.nodes : []) {
					const look = from.node!;
					n.setColor(look.color);
					// Shapes and text settings belong on cards with text; a group or a picture only takes the color.
					if (isTextBox(ctx, n)) {
						const swap = look.text && nodeType(n) === "text" && LOOK_KINDS.has(ctx.data.node(n).get().kind) && LOOK_KINDS.has(look.kind);
						ctx.data.node(n).set({ ...look.look, ...(swap ? { kind: look.kind } : {}) });
					}
					if (withSize && nodeType(n) !== "group" && (n.width !== look.width || n.height !== look.height)) n.resize({ width: look.width, height: look.height });
				}
				for (const e of from.edge ? items.edges : []) {
					e.setColor(from.edge!.color);
					ctx.data.edge(e).set(from.edge!.look);
				}
			});
			if (done) ctx.events.emit("look-applied", canvas, items.nodes.length + items.edges.length);
		};
		const selection = (canvas: CanvasLike) => ({ nodes: selectedNodes(canvas), edges: selectedEdges(canvas) });

		// ---------- where they are offered ----------
		const canSplit = (sel: CanvasItemLike[]) => {
			const nodes = onlyNodes(sel);
			return nodes?.length === 1 && textCard(nodes[0]!) && bestSplit(nodes[0]!.text ?? "") !== null;
		};
		ctx.addMenuButton({ id: "split-card", icon: "scissors-line-dashed", tooltip: () => t("cardTools.split"), order: 610, command: false, isVisible: canSplit, onClick: ({ canvas }) => askSplit(canvas) });
		ctx.addMenuButton({ id: "merge-cards", icon: "combine", tooltip: () => t("cardTools.merge"), order: 611, command: false, isVisible: (sel) => (onlyNodes(sel)?.filter(textCard).length ?? 0) > 1, onClick: ({ canvas }) => merge(canvas) });
		ctx.addMenuButton({
			id: "format-brush",
			icon: "paintbrush",
			tooltip: () => t(copied ? "cardTools.brush.apply" : "cardTools.brush.copy"),
			order: 612,
			command: false,
			isVisible: (sel) => sel.length > 0,
			isActive: () => copied !== null,
			onClick: ({ canvas }) => {
				// First press takes the look; the next one, on other cards, puts it on.
				if (!copied) return copyLook(canvas);
				applyLook(canvas, selection(canvas), false);
				copied = null;
				canvas.menu.render(true);
			},
		});

		const command = (id: string, name: string, icon: string, can: (c: CanvasLike) => boolean, run: (c: CanvasLike) => void) => canvasCommand(ctx, { id, name, icon, can, writable: true }, run);
		command("split", t("cardTools.split"), "scissors-line-dashed", (c) => textCards(c).length === 1, askSplit);
		command("merge", t("cardTools.merge"), "combine", (c) => textCards(c).length > 1, merge);
		command("to-notes", t("cardTools.notes"), "files", (c) => textCards(c).length > 0, (c) => void toNotes(c));
		command("copy-look", t("cardTools.brush.copy"), "paintbrush", (c) => c.selection.size > 0, copyLook);
		command("apply-look", t("cardTools.brush.apply"), "paint-roller", (c) => c.selection.size > 0, (c) => applyLook(c, selection(c), false));
		command("apply-look-size", t("cardTools.brush.applySize"), "paint-roller", (c) => c.selection.size > 0, (c) => applyLook(c, selection(c), true));

		ctx.onNodeMenu((menu, node) => {
			const { canvas } = node;
			if (canvas.readonly) return;
			if (!canvas.selection.has(node)) canvas.selectOnly(node);
			if (canSplit([node])) menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.split")).setIcon("scissors-line-dashed").onClick(() => askSplit(canvas)));
			menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.brush.copy")).setIcon("paintbrush").onClick(() => copyLook(canvas)));
			if (copied) {
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.brush.apply")).setIcon("paint-roller").onClick(() => applyLook(canvas, selection(canvas), false)));
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.brush.applySize")).setIcon("paint-roller").onClick(() => applyLook(canvas, selection(canvas), true)));
			}
		});
		ctx.onSelectionMenu((menu, canvas) => {
			if (canvas.readonly) return;
			const count = textCards(canvas).length;
			if (count > 1) {
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.merge")).setIcon("combine").onClick(() => merge(canvas)));
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.notes")).setIcon("files").onClick(() => void toNotes(canvas)));
			}
			if (copied) {
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.brush.apply")).setIcon("paint-roller").onClick(() => applyLook(canvas, selection(canvas), false)));
				menu.addItem((i) => i.setSection("action").setTitle(t("cardTools.brush.applySize")).setIcon("paint-roller").onClick(() => applyLook(canvas, selection(canvas), true)));
			}
		});
	},
});
