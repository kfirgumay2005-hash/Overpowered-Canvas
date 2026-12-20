import { Modal, Notice, Platform, Setting, type App, type TFile } from "obsidian";
import { defineModule } from "../../core/module";
import type { Translate } from "../../i18n";
import { isCanvasView } from "../../internals/guards";
import type { CanvasLike } from "../../internals/types";
import { logError } from "../../core/log";
import { mergeWithDefaults } from "../../settings/settings";
import { writeOutline } from "../canvas-markdown/outline";
import { buildStructure } from "../canvas-markdown/structure";
import { orderFrames } from "../frames/logic";
import { canvasDirection, isOffBoard, nodeType, selectedNodes } from "../shared";
import { collectFiles } from "./bundle";
import { exportCanvasSvg, svgToPng, type ExportOptions } from "./exporter";
import { htmlPage } from "./html";
import { docx, pptx, type Slide } from "./office";
import { zip } from "./zip";

const FORMATS = ["png", "svg", "html", "pptx", "docx", "zip"] as const;
type Format = (typeof FORMATS)[number];

interface ExportSettings {
	format: Format;
	transparent: boolean;
	privacy: boolean;
	watermark: boolean;
	scale: number;
}

type Choice = ExportSettings & { scope: ExportOptions["scope"] };

class ExportModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private choice: Choice,
		private readonly hasSelection: boolean,
		private readonly onExport: (choice: Choice) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { t, contentEl } = this;
		this.setTitle(t("imageExport.title"));
		this.modalEl.addClass("opc-export-modal");
		const c = this.choice;
		const about = new Setting(contentEl).setName(t("imageExport.format")).addDropdown((d) => {
			for (const f of FORMATS) d.addOption(f, t(`imageExport.format.${f}`));
			d.selectEl.addClass("opc-export-format");
			d.setValue(c.format).onChange((v) => {
				c.format = v as Format;
				update();
			});
		});
		const scope = new Setting(contentEl).setName(t("imageExport.scope")).addDropdown((d) => {
			d.addOption("all", t("imageExport.scope.all"));
			if (this.hasSelection) d.addOption("selection", t("imageExport.scope.selection"));
			d.setValue(this.hasSelection ? c.scope : "all").onChange((v) => (c.scope = v as Choice["scope"]));
		});
		const scaleSetting = new Setting(contentEl).setName(t("imageExport.scale")).addDropdown((d) =>
			d
				.addOptions({ "1": "1×", "2": "2×", "3": "3×" })
				.setValue(String(c.scale))
				.onChange((v) => (c.scale = Number(v))),
		);
		const transparent = new Setting(contentEl)
			.setName(t("imageExport.transparent"))
			.addToggle((tg) => tg.setValue(c.transparent).onChange((v) => (c.transparent = v)));
		const privacy = new Setting(contentEl)
			.setName(t("imageExport.privacy"))
			.setDesc(t("imageExport.privacy.desc"))
			.addToggle((tg) => tg.setValue(c.privacy).onChange((v) => (c.privacy = v)));
		const watermark = new Setting(contentEl)
			.setName(t("imageExport.watermark"))
			.addToggle((tg) => tg.setValue(c.watermark).onChange((v) => (c.watermark = v)));
		const update = () => {
			const f = c.format;
			about.setDesc(t(`imageExport.about.${f}`));
			scaleSetting.settingEl.toggle(f === "png" || f === "pptx");
			transparent.settingEl.toggle(f === "png" || f === "svg");
			watermark.settingEl.toggle(f !== "zip" && f !== "pptx");
			// The Word file holds the cards' text and the ZIP the files themselves: nothing to hide it behind.
			privacy.settingEl.toggle(f !== "zip" && f !== "docx");
			scope.settingEl.toggle(f !== "zip" && f !== "pptx");
		};
		update();
		new Setting(contentEl).addButton((b) =>
			b
				.setButtonText(t("imageExport.export"))
				.setCta()
				.onClick(() => {
					this.close();
					this.onExport(c);
				}),
		);
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** Writes the file: native save dialog on desktop, the vault's attachment folder on mobile. */
async function save(app: App, canvasFile: TFile | null, name: string, data: ArrayBuffer | string): Promise<string | null> {
	const electron = (window as unknown as { electron?: { remote?: { dialog?: { showSaveDialog(opts: object): Promise<{ canceled: boolean; filePath?: string }> } } } }).electron;
	const nodeRequire = (window as unknown as { require?: (m: string) => unknown }).require;
	if (Platform.isDesktopApp && electron?.remote?.dialog && nodeRequire) {
		const ext = name.split(".").pop() ?? "png";
		const res = await electron.remote.dialog.showSaveDialog({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }], properties: ["showOverwriteConfirmation"] });
		if (res.canceled || !res.filePath) return null;
		const fs = nodeRequire("fs") as { promises: { writeFile(p: string, d: Uint8Array | string): Promise<void> } };
		await fs.promises.writeFile(res.filePath, typeof data === "string" ? data : new Uint8Array(data));
		return res.filePath;
	}
	const path = await app.fileManager.getAvailablePathForAttachment(name, canvasFile?.path);
	if (typeof data === "string") await app.vault.create(path, data);
	else await app.vault.createBinary(path, data);
	return path;
}

/** Saves the canvas (or the selection) as a picture, a web page, a presentation, a document or a ZIP with every file it uses. */
export const imageExportModule = defineModule<ExportSettings>({
	id: "image-export",
	name: "imageExport.name",
	description: "imageExport.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: { format: "png", transparent: false, privacy: false, watermark: false, scale: 2 },
	overlapsWith: ["advanced-canvas"],
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return { ...s, format: FORMATS.includes(s.format) ? s.format : defaults.format };
	},

	enable(ctx) {
		const bytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
		const textOf = (canvas: CanvasLike, scope?: ReadonlySet<string>) => {
			const data = canvas.getData();
			const shown = new Set((data.nodes ?? []).filter((n) => canvas.nodes.has(n.id) && (!scope || scope.has(n.id))).map((n) => n.id));
			const { items } = buildStructure(data, { rtl: canvasDirection(canvas) === "rtl", freeLabel: ctx.t("canvasMarkdown.freeNodes"), scope: shown });
			return items.length ? writeOutline(items, { indent: "\t", ids: false, clean: true }) : "";
		};
		/** One slide per group, in the order of the Frames panel; a board without groups is one slide. */
		const slides = async (canvas: CanvasLike, choice: Choice): Promise<Slide[]> => {
			const groups = [...canvas.nodes.values()].filter((n) => nodeType(n) === "group" && !isOffBoard(n));
			const order = orderFrames(groups.map((n) => ({ id: n.id, x: n.x, y: n.y, label: n.label ?? "" })), ctx.data.root(canvas).get().frameOrder, canvasDirection(canvas) === "rtl");
			const out: Slide[] = [];
			const add = async (name: string, ids: Set<string> | undefined, region?: ExportOptions["region"]) => {
				const r = await exportCanvasSvg(canvas, { ...choice, scope: "all", watermark: false, transparent: false, padding: 40, region }, "");
				if (r) out.push({ name, text: choice.privacy ? "" : textOf(canvas, ids), png: await bytes(await svgToPng(r, choice.scale)), width: r.width, height: r.height });
			};
			for (const f of order) {
				const g = canvas.nodes.get(f.id)!;
				const inside = [...canvas.nodes.values()].filter((n) => n !== g && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height);
				await add(f.label || String(out.length + 1), new Set(inside.map((n) => n.id)), { minX: g.x, minY: g.y, maxX: g.x + g.width, maxY: g.y + g.height });
			}
			if (!out.length) await add(canvas.view.file?.basename ?? "1", undefined);
			return out;
		};
		/** The file's contents; null when there is nothing to export. */
		const make = async (canvas: CanvasLike, choice: Choice): Promise<ArrayBuffer | string | null> => {
			const { format } = choice;
			const name = canvas.view.file?.basename ?? "Canvas";
			const board = getComputedStyle(canvas.wrapperEl).getPropertyValue("--canvas-background").trim() || "#ffffff";
			if (format === "zip") {
				if (!canvas.view.file) return null;
				await canvas.view.save();
				return zip(await collectFiles(ctx.app, canvas.view.file)).buffer;
			}
			if (format === "pptx") {
				const all = await slides(canvas, choice);
				return all.length ? pptx(all, board).buffer : null;
			}
			const result = await exportCanvasSvg(canvas, { ...choice, transparent: choice.transparent && (format === "png" || format === "svg"), privacy: choice.privacy && format !== "docx", padding: 40 }, ctx.t("imageExport.watermarkText"));
			if (!result) return null;
			if (format === "svg") return result.svg;
			if (format === "png") return (await svgToPng(result, choice.scale)).arrayBuffer();
			if (format === "html") return htmlPage(name, result, board, { in: ctx.t("imageExport.zoomIn"), out: ctx.t("imageExport.zoomOut"), fit: ctx.t("imageExport.fit") });
			const scope = choice.scope === "selection" ? new Set(selectedNodes(canvas).map((n) => n.id)) : undefined;
			return docx(name, textOf(canvas, scope), { png: await bytes(await svgToPng(result, 2)), width: result.width, height: result.height }).buffer;
		};
		const run = async (canvas: CanvasLike, choice: Choice) => {
			const notice = new Notice(ctx.t("imageExport.working"), 0);
			try {
				const base = canvas.view.file?.basename ?? "canvas";
				const out = await make(canvas, choice);
				if (out === null) {
					new Notice(ctx.t("imageExport.empty"));
					return;
				}
				const where = await save(ctx.app, canvas.view.file, `${base}.${choice.format}`, out);
				if (!where) return;
				new Notice(ctx.t("imageExport.saved", { path: where }));
				ctx.events.emit("board-exported", canvas, choice.format, where);
			} catch (error) {
				logError("[overpowered-canvas] export failed", error);
				new Notice(ctx.t("imageExport.failed"));
			} finally {
				notice.hide();
			}
		};

		const open = (canvas: CanvasLike) => {
			const s = ctx.settings;
			new ExportModal(ctx.app, ctx.t, { ...s, scope: canvas.selection.size > 0 ? "selection" : "all" }, canvas.selection.size > 0, (choice) => {
				const { scope: _scope, ...remember } = choice;
				void ctx.updateSettings(remember);
				void run(canvas, choice);
			}).open();
		};

		ctx.addCommand({
			id: "export-image",
			name: ctx.t("imageExport.command"),
			icon: "image-down",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				if (!canvas) return false;
				if (!checking) open(canvas);
				return true;
			},
		});
		// "More options" menu of the canvas view.
		ctx.registerEvent(
			ctx.app.workspace.on("file-menu", (menu, _file, source, leaf) => {
				const view = leaf?.view;
				if (source !== "more-options" || !isCanvasView(view)) return;
				menu.addItem((item) => item.setSection("action").setTitle(ctx.t("imageExport.command")).setIcon("image-down").onClick(() => open(view.canvas)));
			}),
		);
		ctx.onSelectionMenu((menu, canvas) => menu.addItem((item) => item.setSection("action").setTitle(ctx.t("imageExport.command")).setIcon("image-down").onClick(() => open(canvas))));
	},
});
