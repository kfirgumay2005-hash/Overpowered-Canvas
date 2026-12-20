import { FuzzySuggestModal, normalizePath, Notice, Setting, TFile, TFolder, type App } from "obsidian";
import { defineModule } from "../../core/module";
import { mergeWithDefaults } from "../../settings/settings";
import type { CanvasLike } from "../../internals/types";
import { showPopover } from "../../ui/picker";
import { canvasCommand, IMAGE_EXTENSIONS, isImageCard, mutate, onlyNodes, randomId, selectedNodes } from "../shared";

interface StickerSettings {
	/** Vault folder with the sticker pictures. */
	folder: string;
	/** Longest side of a new sticker, in canvas units. */
	size: number;
}

class FolderPicker extends FuzzySuggestModal<TFolder> {
	constructor(
		app: App,
		private readonly onPick: (path: string) => void,
	) {
		super(app);
	}
	getItems(): TFolder[] {
		return this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder);
	}
	getItemText(f: TFolder): string {
		return f.path;
	}
	onChooseItem(f: TFolder): void {
		this.onPick(f.path);
	}
}

/** Stickers: pictures of a folder you choose, placed without a card around them. */
export const stickersModule = defineModule<StickerSettings>({
	id: "stickers",
	name: "stickers.name",
	description: "stickers.desc",
	group: "drawing",
	defaultEnabled: true,
	defaultSettings: { folder: "Stickers", size: 160 },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return { folder: typeof s.folder === "string" ? s.folder : defaults.folder, size: typeof s.size === "number" && s.size >= 40 && s.size <= 600 ? s.size : defaults.size };
	},

	enable(ctx) {
		const { app, t } = ctx;
		const pictures = (): TFile[] => {
			const root = app.vault.getAbstractFileByPath(normalizePath(ctx.settings.folder) || "/");
			const out: TFile[] = [];
			const walk = (f: TFolder) => {
				for (const c of f.children) {
					if (c instanceof TFolder) walk(c);
					else if (c instanceof TFile && IMAGE_EXTENSIONS.has(c.extension.toLowerCase())) out.push(c);
				}
			};
			if (root instanceof TFolder) walk(root);
			return out.sort((a, b) => a.basename.localeCompare(b.basename, undefined, { numeric: true }));
		};
		const place = async (canvas: CanvasLike, file: TFile) => {
			// The sticker takes the picture's own proportions.
			const img = new Image();
			img.src = app.vault.getResourcePath(file);
			await img.decode().catch(() => undefined);
			const w = img.naturalWidth || 1;
			const h = img.naturalHeight || 1;
			const k = ctx.settings.size / Math.max(w, h);
			const width = Math.max(20, Math.round(w * k));
			const height = Math.max(20, Math.round(h * k));
			const c = canvas.posCenter();
			const id = randomId();
			mutate(ctx, canvas, () => canvas.importData({ nodes: [{ id, type: "file", file: file.path, x: Math.round(c.x - width / 2), y: Math.round(c.y - height / 2), width, height, "x-opc": { sticker: true } }], edges: [] }, false));
			const node = canvas.nodes.get(id);
			if (!node) return;
			canvas.selectOnly(node);
			ctx.events.emit("sticker-added", canvas, node);
		};
		const choose = (canvas: CanvasLike, anchor: HTMLElement) => {
			const files = pictures();
			if (!files.length) return void new Notice(t("stickers.empty", { folder: ctx.settings.folder || "/" }), 8000);
			showPopover(anchor, (el, close) => {
				el.addClass("opc-stickers");
				for (const f of files.slice(0, 300)) {
					const b = el.createEl("button", { cls: "opc-sticker-choice clickable-icon", attr: { "aria-label": f.basename } });
					b.createEl("img", { attr: { src: app.vault.getResourcePath(f), alt: f.basename, loading: "lazy", draggable: "false" } });
					b.addEventListener("click", () => {
						close();
						void place(canvas, f);
					});
				}
			});
		};

		ctx.addCardMenuButton({ id: "stickers", icon: "sticker", tooltip: () => t("stickers.add"), order: 60, onClick: (canvas, evt) => choose(canvas, evt.currentTarget as HTMLElement) });
		canvasCommand(ctx, { id: "add", name: t("stickers.add"), icon: "sticker", writable: true }, (canvas) => choose(canvas, canvas.cardMenuEl));
		const images = (canvas: CanvasLike) => selectedNodes(canvas).filter(isImageCard);
		ctx.addMenuButton({
			id: "sticker",
			icon: "sticker",
			tooltip: () => t("stickers.toggle"),
			order: 655,
			isVisible: (sel) => !!onlyNodes(sel)?.every(isImageCard),
			isActive: (sel) => !!onlyNodes(sel)?.every((n) => ctx.data.node(n).get().sticker),
			onClick: ({ canvas }) => {
				const nodes = images(canvas);
				const on = !nodes.every((n) => ctx.data.node(n).get().sticker);
				mutate(ctx, canvas, () => nodes.forEach((n) => ctx.data.node(n).set({ sticker: on || undefined })));
			},
		});
		ctx.decorateNodes({
			apply: (node, extra) => node.nodeEl.toggleClass("opc-sticker", !!extra.sticker && isImageCard(node)),
			clear: (node) => node.nodeEl.removeClass("opc-sticker"),
		});
	},

	renderSettings(el, ctx) {
		const folder = new Setting(el).setName(ctx.t("stickers.folder.name")).setDesc(ctx.t("stickers.folder.desc"));
		folder.addText((x) => {
			x.setValue(ctx.settings.folder).onChange((v) => void ctx.updateSettings({ folder: v.trim() }));
			folder.addExtraButton((b) =>
				b
					.setIcon("folder")
					.setTooltip(ctx.t("stickers.folder.name"))
					.onClick(() => new FolderPicker(ctx.app, (path) => (x.setValue(path), void ctx.updateSettings({ folder: path }))).open()),
			);
		});
		new Setting(el)
			.setName(ctx.t("stickers.size.name"))
			.setDesc(ctx.t("stickers.size.desc"))
			.addSlider((s) => s.setLimits(40, 600, 20).setValue(ctx.settings.size).onChange((v) => void ctx.updateSettings({ size: v })));
	},
});
