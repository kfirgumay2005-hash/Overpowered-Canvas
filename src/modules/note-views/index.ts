import { FuzzySuggestModal, Notice, Setting, TFile, type App, type Editor } from "obsidian";
import { defineModule } from "../../core/module";
import { embedRegistry, type EmbedContext } from "../../internals/app";
import type { CanvasLike } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { pagesHost } from "../pages/api";
import { canvasCommand, selectedNodes } from "../shared";
import { fitRegion, formatSize, formatView, parseView, type Region } from "./logic";
import { endParked, NoteView, type Section } from "./window";

interface NoteViewSettings {
	/** `![[board.canvas]]` without a view shows the whole board this way too. */
	plain: boolean;
}

/** The size a view starts with in a note. */
const START = { width: 700, height: 420 };
const GROUP_NAME = 40;
const AROUND = 30;
/** Below this zoom a board shows its cards as plain boxes, as the canvas itself does. */
const TEXT_ZOOM = -3.5;

class BoardPicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		placeholder: string,
		private readonly onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.app.vault
			.getFiles()
			.filter((f) => f.extension === "canvas")
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}
	getItemText(f: TFile): string {
		return f.path.slice(0, -".canvas".length);
	}
	onChooseItem(f: TFile): void {
		this.onPick(f);
	}
}

/**
 * A part of a board inside a note, live: `![[board.canvas#view=x,y,width,height|600x400]]`. Drag
 * the box larger or smaller, move and zoom what it shows; both are kept in the link.
 */
export const noteViewsModule = defineModule<NoteViewSettings>({
	id: "note-views",
	name: "noteViews.name",
	description: "noteViews.desc",
	group: "notes",
	defaultEnabled: true,
	defaultSettings: { plain: true },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return { plain: typeof s.plain === "boolean" ? s.plain : defaults.plain };
	},

	enable(ctx) {
		const { app, t } = ctx;
		const sections = new WeakMap<HTMLElement, Section>();
		const guests = new WeakSet<CanvasLike>();
		ctx.register(endParked);

		const registry = embedRegistry(app);
		if (registry?.embedByExtension.canvas) {
			ctx.patch("embedRegistry.canvas (views)", registry.embedByExtension, {
				canvas: (next) =>
					function (this: unknown, embed: EmbedContext, file: TFile, subpath: string) {
						const spec = parseView(subpath) ?? (!subpath && ctx.settings.plain ? { region: null, page: "" } : null);
						// A hover preview keeps the core's small map.
						return spec && !embed.containerEl.closest(".hover-popover") ? new NoteView(ctx, embed, file, spec, sections, guests) : next.call(this, embed, file, subpath);
					},
			});
		}
		ctx.registerMarkdownPostProcessor((el, info) => {
			for (const embed of el.querySelectorAll<HTMLElement>(".internal-embed")) sections.set(embed, { el, info: () => info.getSectionInfo(el) });
		});
		// Shown to be read: the cards' text stays at zooms where the board itself drops it.
		ctx.intercept("node-breakpoint", (node, show) => (!show && guests.has(node.canvas) && node.canvas.zoom > TEXT_ZOOM ? true : undefined));

		// ---------- from the board ----------

		const copy = (canvas: CanvasLike, of: "view" | "selection") => {
			const file = canvas.view.file;
			if (!file) return;
			let region: Region;
			let { width, height } = START;
			if (of === "selection") {
				const boxes = selectedNodes(canvas).map((n) => n.getBBox());
				const minX = Math.min(...boxes.map((b) => b.minX)) - AROUND;
				// A group's name is above its box.
				const minY = Math.min(...selectedNodes(canvas).map((n) => n.getBBox().minY - (n.getData().type === "group" ? GROUP_NAME : 0))) - AROUND;
				region = { x: minX, y: minY, width: Math.max(...boxes.map((b) => b.maxX)) + AROUND - minX, height: Math.max(...boxes.map((b) => b.maxY)) + AROUND - minY };
				// Small things are not blown up past their own size.
				width = Math.round(Math.min(START.width, Math.max(240, region.width)));
			} else {
				const v = canvas.getViewportBBox();
				region = { x: v.minX, y: v.minY, width: v.maxX - v.minX, height: v.maxY - v.minY };
			}
			height = Math.round(Math.min(700, Math.max(120, (width * region.height) / region.width)));
			const page = pagesHost.api?.current(canvas) ?? "";
			const link = `![[${app.metadataCache.fileToLinktext(file, "", false)}${formatView({ region: fitRegion(region, { width, height }), page })}|${formatSize({ width, height })}]]`;
			void navigator.clipboard.writeText(link);
			new Notice(t("noteViews.copied"));
			ctx.events.emit("note-view-copied", canvas, link);
		};
		canvasCommand(ctx, { id: "copy-view", name: t("noteViews.copyView"), icon: "picture-in-picture", can: (c) => !!c.view.file }, (c) => copy(c, "view"));
		canvasCommand(ctx, { id: "copy-selection", name: t("noteViews.copySelection"), icon: "picture-in-picture", can: (c) => !!c.view.file && selectedNodes(c).length > 0 }, (c) => copy(c, "selection"));
		ctx.onNodeMenu((menu, node) =>
			menu.addItem((i) =>
				i
					.setSection("action")
					.setTitle(t("noteViews.copySelection"))
					.setIcon("picture-in-picture")
					.onClick(() => {
						if (!node.canvas.selection.has(node)) node.canvas.selectOnly(node);
						copy(node.canvas, "selection");
					}),
			),
		);
		ctx.onSelectionMenu((menu, canvas) => {
			if (selectedNodes(canvas).length) menu.addItem((i) => i.setSection("action").setTitle(t("noteViews.copySelection")).setIcon("picture-in-picture").onClick(() => copy(canvas, "selection")));
		});

		// ---------- from the note ----------

		const insert = (editor: Editor, notePath: string) =>
			new BoardPicker(app, t("noteViews.pick"), (file) => {
				const link = `![[${app.metadataCache.fileToLinktext(file, notePath, false)}#view=fit|${formatSize(START)}]]`;
				const { line, ch } = editor.getCursor("from");
				const before = editor.getLine(line).slice(0, ch).trim() ? "\n\n" : "";
				editor.replaceSelection(`${before}${link}\n`);
			}).open();
		ctx.addCommand({ id: "insert", name: t("noteViews.insert"), icon: "picture-in-picture", editorCallback: (editor, view) => insert(editor, view.file?.path ?? "") });
		ctx.registerEvent(
			app.workspace.on("editor-menu", (menu, editor, view) => {
				if (view.file?.extension === "md") menu.addItem((i) => i.setSection("insert").setTitle(t("noteViews.insert")).setIcon("picture-in-picture").onClick(() => insert(editor, view.file?.path ?? "")));
			}),
		);
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("noteViews.plain.name"))
			.setDesc(ctx.t("noteViews.plain.desc"))
			.addToggle((x) => x.setValue(ctx.settings.plain).onChange((v) => void ctx.updateSettings({ plain: v })));
	},
});
