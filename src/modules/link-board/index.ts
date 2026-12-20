import { Notice, Setting, TFile, TFolder, type TAbstractFile } from "obsidian";
import { defineModule } from "../../core/module";
import { mergeWithDefaults } from "../../settings/settings";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { canvasCommand, canvasDirection, createCanvasFile, isOffBoard, mutate, nodeType, openCanvas, randomId, selectedNodes } from "../shared";
import { folderBoard, linkBoard, slideFree, type BoardData, type FolderEntry, type LinkSource } from "./logic";

interface LinkBoardSettings {
	depth: number;
	incoming: boolean;
	outgoing: boolean;
	max: number;
}

const CARD = { width: 320, height: 220 };
const FOLDER_CARD = { width: 260, height: 160 };

/** Boards drawn for you: a note with everything it links to and is linked from, or a folder with its files. */
export const linkBoardModule = defineModule<LinkBoardSettings>({
	id: "link-board",
	name: "linkBoard.name",
	description: "linkBoard.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: { depth: 1, incoming: true, outgoing: true, max: 80 },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && v >= lo && v <= hi ? Math.round(v) : d);
		return { depth: int(s.depth, 1, 3, defaults.depth), incoming: s.incoming !== false, outgoing: s.outgoing !== false, max: int(s.max, 5, 500, defaults.max) };
	},

	enable(ctx) {
		const { app, t } = ctx;
		const rtl = () => activeDocument.body.hasClass("mod-rtl");

		/** The vault's links both ways, read once per board. */
		const links = (): LinkSource => {
			const resolved = app.metadataCache.resolvedLinks;
			const back = new Map<string, string[]>();
			for (const [from, to] of Object.entries(resolved)) {
				// A board shows a note; it doesn't write about it.
				if (from.endsWith(".canvas")) continue;
				for (const p of Object.keys(to)) (back.get(p) ?? back.set(p, []).get(p)!).push(from);
			}
			const exists = (p: string) => app.vault.getAbstractFileByPath(p) instanceof TFile;
			return { out: (p) => Object.keys(resolved[p] ?? {}).filter(exists), in: (p) => (back.get(p) ?? []).filter(exists) };
		};
		const build = (file: TFile, right: boolean): BoardData => linkBoard(file.path, links(), { ...ctx.settings, card: CARD, rtl: right, newId: () => randomId() });

		const show = async (data: BoardData, folder: string, name: string) => {
			try {
				const file = await createCanvasFile(ctx, folder, name, data);
				const canvas = await openCanvas(ctx, file, true);
				canvas?.zoomToFit();
				ctx.events.emit("board-from-links", file, data.nodes.length);
			} catch (error) {
				new Notice(t("linkBoard.failed", { error: String(error) }));
			}
		};
		const fromNote = (file: TFile) => {
			const data = build(file, rtl());
			if (data.nodes.length < 2) return void new Notice(t("linkBoard.none"));
			void show(data, file.parent?.path ?? "", t("linkBoard.noteName", { name: file.basename }));
		};
		const fromFolder = (folder: TFolder) => {
			const entry = (f: TFolder): FolderEntry => ({
				name: f.name || app.vault.getName(),
				children: [...f.children]
					.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
					.map((c) => (c instanceof TFolder ? entry(c) : { name: c.name, path: c.path })),
			});
			const data = folderBoard(entry(folder), { card: FOLDER_CARD, columns: 4, max: ctx.settings.max, rtl: rtl(), newId: () => randomId() });
			if (data.nodes.every((n) => n.type === "group")) return void new Notice(t("linkBoard.emptyFolder"));
			void show(data, folder.parent?.path ?? "", folder.name || app.vault.getName());
		};

		/** Adds what a note card links to (and what links to it) around it, skipping notes already on the board. */
		const expand = (canvas: CanvasLike, card: CanvasNodeLike) => {
			const file = card.file;
			if (!(file instanceof TFile)) return;
			const data = build(file, canvasDirection(canvas) === "rtl");
			const here = new Map([...canvas.nodes.values()].filter((n) => n.file instanceof TFile && !n.id.includes("~")).map((n) => [n.file!.path, n.id]));
			here.set(file.path, card.id);
			const ids = new Map(data.nodes.map((n) => [n.id, here.get(n.file!) ?? n.id]));
			const center = data.nodes.find((n) => n.file === file.path)!;
			const dx = card.x + card.width / 2 - center.x - center.width / 2;
			const dy = card.y + card.height / 2 - center.y - center.height / 2;
			const cards = [...canvas.nodes.values()].filter((n) => nodeType(n) !== "group" && !isOffBoard(n));
			const nodes = slideFree(data.nodes.filter((n) => !here.has(n.file!)).map((n) => ({ ...n, x: Math.round(n.x + dx), y: Math.round(n.y + dy) })), cards);
			const joined = new Set([...canvas.edges.values()].map((e) => `${e.from.node.id}>${e.to.node.id}`));
			const edges = data.edges.map((e) => ({ ...e, fromNode: ids.get(e.fromNode)!, toNode: ids.get(e.toNode)! })).filter((e) => !joined.has(`${e.fromNode}>${e.toNode}`));
			if (!nodes.length && !edges.length) return void new Notice(t("linkBoard.none"));
			mutate(ctx, canvas, () => canvas.importData({ nodes, edges }, false));
			new Notice(t("linkBoard.added", { count: nodes.length }));
			ctx.events.emit("linked-notes-added", canvas, card, nodes.length);
		};
		const noteCard = (canvas: CanvasLike) => {
			const nodes = selectedNodes(canvas);
			const n = nodes[0];
			return nodes.length === 1 && n && nodeType(n) === "file" && n.file instanceof TFile && n.file.extension === "md" ? n : null;
		};

		ctx.addCommand({
			id: "from-note",
			name: t("linkBoard.fromNote"),
			icon: "waypoints",
			checkCallback: (checking) => {
				const file = app.workspace.getActiveFile();
				if (file?.extension !== "md") return false;
				if (!checking) fromNote(file);
				return true;
			},
		});
		canvasCommand(ctx, { id: "expand", name: t("linkBoard.expand"), icon: "waypoints", writable: true, can: (c) => !!noteCard(c) }, (c) => expand(c, noteCard(c)!));
		ctx.onNodeMenu((menu, node) => {
			if (node.canvas.readonly || nodeType(node) !== "file" || !(node.file instanceof TFile) || node.file.extension !== "md") return;
			menu.addItem((i) => i.setSection("action").setTitle(t("linkBoard.expand")).setIcon("waypoints").onClick(() => expand(node.canvas, node)));
		});
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
				if (file instanceof TFolder) menu.addItem((i) => i.setSection("action").setTitle(t("linkBoard.fromFolder")).setIcon("folder-tree").onClick(() => fromFolder(file)));
				else if (file instanceof TFile && file.extension === "md") menu.addItem((i) => i.setSection("action").setTitle(t("linkBoard.fromNote")).setIcon("waypoints").onClick(() => fromNote(file)));
			}),
		);
	},

	renderSettings(el, ctx) {
		const { t } = ctx;
		new Setting(el)
			.setName(t("linkBoard.depth.name"))
			.setDesc(t("linkBoard.depth.desc"))
			.addSlider((s) => s.setLimits(1, 3, 1).setValue(ctx.settings.depth).onChange((v) => void ctx.updateSettings({ depth: v })));
		new Setting(el).setName(t("linkBoard.outgoing.name")).addToggle((x) => x.setValue(ctx.settings.outgoing).onChange((v) => void ctx.updateSettings({ outgoing: v })));
		new Setting(el).setName(t("linkBoard.incoming.name")).addToggle((x) => x.setValue(ctx.settings.incoming).onChange((v) => void ctx.updateSettings({ incoming: v })));
		new Setting(el)
			.setName(t("linkBoard.max.name"))
			.setDesc(t("linkBoard.max.desc"))
			.addSlider((s) => s.setLimits(10, 500, 10).setValue(ctx.settings.max).onChange((v) => void ctx.updateSettings({ max: v })));
	},
});
