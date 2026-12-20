import { moment as obsidianMoment, normalizePath, Notice, Setting, TFile } from "obsidian";
import { logError } from "../../core/log";
import { defineModule } from "../../core/module";
import type { CanvasLike } from "../../internals/types";
import { canvasCommand, mutate, nodeType, randomId } from "../shared";
import { dailyPath, fillTemplate, type DailyOptions } from "./logic";

interface PickSettings {
	/** Make today's note when it doesn't exist yet. */
	create: boolean;
}

const moment = obsidianMoment as unknown as () => { format(pattern: string): string };
/** How often an open board checks whether the day changed (ms). */
const CHECK = 60_000;

/** Today's daily note as a card that moves on to the next day's note by itself, and a card with a random note. */
export const notePicksModule = defineModule<PickSettings>({
	id: "note-picks",
	name: "notePicks.name",
	description: "notePicks.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: { create: true },
	sanitizeSettings: (raw) => ({ create: (raw as Partial<PickSettings> | null)?.create !== false }),

	enable(ctx) {
		const { app, t } = ctx;
		const { vault } = app;
		const options = (): DailyOptions => {
			const plugins = (app as unknown as { internalPlugins?: { plugins?: Record<string, { instance?: { options?: DailyOptions } }> } }).internalPlugins?.plugins;
			return plugins?.["daily-notes"]?.instance?.options ?? {};
		};
		const format = (p: string) => moment().format(p);

		/** Today's note; made from the daily notes template when missing and allowed. One at a time. */
		let making: Promise<TFile | null> | null = null;
		const today = (create: boolean): Promise<TFile | null> => {
			const opts = options();
			const path = normalizePath(dailyPath(opts, format));
			const file = vault.getAbstractFileByPath(path);
			if (file instanceof TFile) return Promise.resolve(file);
			if (!create) return Promise.resolve(null);
			making ??= (async () => {
				const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
				if (folder && !vault.getAbstractFileByPath(folder)) await vault.createFolder(folder);
				const template = opts.template ? app.metadataCache.getFirstLinkpathDest(opts.template, "") : null;
				const name = path.slice(path.lastIndexOf("/") + 1, -3);
				return vault.create(path, template ? fillTemplate(await vault.cachedRead(template), name, format) : "");
			})().finally(() => (making = null));
			return making;
		};

		const place = (canvas: CanvasLike, file: TFile, extra: Record<string, unknown>, kind: "daily" | "random") => {
			const id = randomId();
			const { width, height } = canvas.config.defaultFileNodeDimensions;
			const c = canvas.posCenter();
			mutate(ctx, canvas, () => canvas.importData({ nodes: [{ id, type: "file", file: file.path, x: Math.round(c.x - width / 2), y: Math.round(c.y - height / 2), width, height, ...extra }], edges: [] }, false));
			const node = canvas.nodes.get(id);
			if (!node) return;
			canvas.selectOnly(node);
			ctx.events.emit("note-picked", canvas, node, kind);
		};
		const failed = (error: unknown) => {
			logError("[overpowered-canvas] note-picks:", error);
			new Notice(t("notePicks.failed"));
		};

		canvasCommand(ctx, { id: "add-daily", name: t("notePicks.daily"), icon: "calendar-days", writable: true }, (canvas) => {
			today(true).then((file) => file && place(canvas, file, { "x-opc": { live: "daily" } }, "daily"), failed);
		});
		canvasCommand(ctx, { id: "add-random", name: t("notePicks.random"), icon: "dices", writable: true }, (canvas) => {
			const here = new Set([...canvas.nodes.values()].map((n) => n.file?.path));
			const notes = vault.getMarkdownFiles().filter((f) => !here.has(f.path) && !f.path.startsWith(`${ctx.filesFolder()}/`));
			const file = notes[Math.floor(Math.random() * notes.length)];
			if (file) place(canvas, file, {}, "random");
			else new Notice(t("notePicks.noNotes"));
		});

		/** Moves the daily cards of a board on to today's note. Not an undo step: no one did it. */
		const follow = async (canvas: CanvasLike) => {
			if (canvas.readonly || !ctx.data.isWritable(canvas)) return;
			const cards = [...canvas.nodes.values()].filter((n) => nodeType(n) === "file" && !n.id.includes("~") && ctx.data.node(n).get().live === "daily");
			if (!cards.length) return;
			const file = await today(ctx.settings.create);
			if (!file) return;
			const old = cards.filter((n) => canvas.nodes.get(n.id) === n && (n.file?.path ?? n.filePath) !== file.path);
			if (!old.length || canvas.readonly) return;
			for (const n of old) n.setData({ ...n.getData(), file: file.path });
			canvas.requestSave(false);
			canvas.overrideHistory();
		};
		const followAll = () => ctx.canvases().forEach((c) => void follow(c).catch(failed));
		ctx.registerInterval(window.setInterval(followAll, CHECK));
		// The board's cards and the vault's index are there a moment after it opens.
		ctx.on("data-load", (canvas) => void window.setTimeout(() => void follow(canvas).catch(failed), 800));
		app.workspace.onLayoutReady(() => window.setTimeout(followAll, 1500));
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("notePicks.create.name"))
			.setDesc(ctx.t("notePicks.create.desc"))
			.addToggle((x) => x.setValue(ctx.settings.create).onChange((v) => void ctx.updateSettings({ create: v })));
	},
});
