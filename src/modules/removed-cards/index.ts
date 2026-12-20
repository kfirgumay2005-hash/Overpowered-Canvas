import { normalizePath, Setting, TFile } from "obsidian";
import { logError } from "../../core/log";
import { defineModule } from "../../core/module";
import type { CanvasFileData, CanvasNodeData } from "../../data/json-canvas";
import type { CanvasLike } from "../../internals/types";
import { appendRemoved, removedContents } from "./logic";

export const REMOVED_NOTE = "Removed cards.md";
/** A card counts as deleted once the board was left alone this long: an undo brings it back before that. */
const QUIET = 20_000;
/** By then the core has saved a board that was closed. */
const SAVED = 2000;

/** Keeps what deleted cards said in a note, so nothing is lost for good. Off until turned on. */
export const removedCardsModule = defineModule({
	id: "removed-cards",
	name: "removedCards.name",
	description: "removedCards.desc",
	group: "data",
	defaultEnabled: false,
	defaultSettings: {},

	enable(ctx) {
		const { vault } = ctx.app;
		interface Watch {
			path: string;
			name: string;
			nodes: CanvasNodeData[];
			timer: number;
		}
		const boards = new Map<CanvasLike, Watch>();
		const path = () => normalizePath(`${ctx.filesFolder()}/${REMOVED_NOTE}`);

		const read = (canvas: CanvasLike): CanvasNodeData[] => (canvas.getData().nodes ?? []).filter((n) => !n.id.includes("~"));
		let queue = Promise.resolve();
		const write = (name: string, contents: string[]) => {
			const when = `[[${name}]] · ${new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
			const heading = ctx.t("removedCards.name");
			queue = queue
				.then(async () => {
					const file = vault.getAbstractFileByPath(path());
					if (file instanceof TFile) return void (await vault.process(file, (text) => appendRemoved(text, heading, contents, when)));
					const folder = ctx.filesFolder();
					if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
					await vault.create(path(), appendRemoved("", heading, contents, when));
				})
				.catch((error: unknown) => logError("[overpowered-canvas] removed-cards:", error));
		};
		/** The board is closed, or its tab shows another one, with deletions not looked at yet: its file tells. */
		const leave = (canvas: CanvasLike) => {
			const w = boards.get(canvas);
			boards.delete(canvas);
			if (!w?.timer) return;
			window.clearTimeout(w.timer);
			window.setTimeout(() => {
				const file = vault.getAbstractFileByPath(w.path);
				if (!(file instanceof TFile)) return;
				void vault.read(file).then((text) => {
					const gone = removedContents(w.nodes, (JSON.parse(text || "{}") as CanvasFileData).nodes ?? []);
					if (gone.length) write(w.name, gone);
				}).catch((error: unknown) => logError("[overpowered-canvas] removed-cards:", error));
			}, SAVED);
		};
		const start = (canvas: CanvasLike) => {
			leave(canvas);
			const file = canvas.view.file;
			// The practice boards of the tutorials are no one's cards.
			if (!file || file.path.startsWith(`${ctx.filesFolder()}/`)) return;
			boards.set(canvas, { path: file.path, name: file.basename, nodes: read(canvas), timer: 0 });
		};

		const check = (canvas: CanvasLike) => {
			const w = boards.get(canvas);
			if (!w) return;
			window.clearTimeout(w.timer);
			w.timer = 0;
			// The tab shows another file by now: its cards are not this board's.
			if (canvas.view.file?.path !== w.path) return;
			const now = read(canvas);
			const gone = removedContents(w.nodes, now);
			w.nodes = now;
			if (gone.length) write(w.name, gone);
		};
		const later = (canvas: CanvasLike) => {
			const w = boards.get(canvas);
			if (!w) return;
			window.clearTimeout(w.timer);
			w.timer = window.setTimeout(() => check(canvas), QUIET);
		};
		ctx.on("node-removed", (node) => later(node.canvas));
		// A card added or edited since is part of the board a later deletion is compared with.
		ctx.on("node-added", (node) => later(node.canvas));
		ctx.on("node-editing", (node, editing) => !editing && later(node.canvas));
		ctx.on("data-load", (canvas) => void window.setTimeout(() => start(canvas)));
		ctx.registerEvent(
			vault.on("rename", (file, oldPath) => {
				for (const w of boards.values()) if (w.path === oldPath && file instanceof TFile) Object.assign(w, { path: file.path, name: file.basename });
			}),
		);
		ctx.onCanvas((canvas) => {
			start(canvas);
			return () => leave(canvas);
		});
	},

	renderSettings(el, ctx) {
		new Setting(el).setName(ctx.t("removedCards.note.name")).setDesc(ctx.t("removedCards.note.desc", { path: normalizePath(`${ctx.filesFolder()}/${REMOVED_NOTE}`) }));
	},
});
