import { FuzzySuggestModal, Modal, Setting, TFile, type App } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { BACKGROUND_FITS, type BackgroundFit, type BoardBackground } from "../../data/schema";
import type { CanvasLike } from "../../internals/types";
import { canvasCommand, IMAGE_EXTENSIONS, mutate } from "../shared";

type Ctx = ModuleContext<object>;

export class ImagePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		placeholder: string,
		private readonly onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}
	getItems(): TFile[] {
		return this.app.vault.getFiles().filter((f) => IMAGE_EXTENSIONS.has(f.extension.toLowerCase()));
	}
	getItemText(file: TFile): string {
		return file.path;
	}
	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

class BackgroundModal extends Modal {
	private value: BoardBackground;

	constructor(
		private readonly ctx: Ctx,
		initial: BoardBackground,
		private readonly preview: (b: BoardBackground | undefined) => void,
		private readonly onApply: (b: BoardBackground | undefined) => void,
		private readonly onCancel: () => void,
	) {
		super(ctx.app);
		this.value = { ...initial };
	}
	private applied = false;

	override onOpen(): void {
		this.setTitle(this.ctx.t("boardBackground.command"));
		this.modalEl.addClass("opc-background-modal");
		this.draw();
	}

	private draw(): void {
		const { t } = this.ctx;
		const { contentEl, value } = this;
		const set = (patch: Partial<BoardBackground>) => {
			this.value = { ...this.value, ...patch };
			this.preview(this.value);
		};
		contentEl.empty();
		const color = new Setting(contentEl).setName(t("boardBackground.color")).addColorPicker((c) => c.setValue(value.color ?? "#ffffff").onChange((v) => set({ color: v })));
		if (value.color)
			color.addExtraButton((b) =>
				b
					.setIcon("x")
					.setTooltip(t("boardBackground.none"))
					.onClick(() => {
						set({ color: undefined });
						this.draw();
					}),
			);
		const image = new Setting(contentEl)
			.setName(t("boardBackground.image"))
			.setDesc(value.image ?? t("boardBackground.none"))
			.addButton((b) =>
				b.setButtonText(t("boardBackground.choose")).onClick(() =>
					new ImagePicker(this.app, t("boardBackground.choose"), (file) => {
						set({ image: file.path });
						this.draw();
					}).open(),
				),
			);
		if (value.image) {
			image.addExtraButton((b) =>
				b
					.setIcon("x")
					.setTooltip(t("boardBackground.none"))
					.onClick(() => {
						set({ image: undefined });
						this.draw();
					}),
			);
			new Setting(contentEl).setName(t("boardBackground.fit")).addDropdown((d) => {
				for (const f of BACKGROUND_FITS) d.addOption(f, t(`boardBackground.fit.${f}`));
				d.setValue(value.fit ?? "cover").onChange((v) => set({ fit: v as BackgroundFit }));
			});
			new Setting(contentEl).setName(t("boardBackground.opacity")).addSlider((s) => s.setLimits(5, 100, 5).setValue(Math.round((value.opacity ?? 1) * 100)).onChange((v) => set({ opacity: v / 100 })));
		}
		new Setting(contentEl)
			.addButton((b) => b.setButtonText(t("boardBackground.remove")).onClick(() => this.finish(undefined)))
			.addButton((b) => b.setButtonText(t("common.apply")).setCta().onClick(() => this.finish(this.value)));
	}

	private finish(b: BoardBackground | undefined): void {
		this.applied = true;
		this.close();
		this.onApply(b && (b.color || b.image) ? b : undefined);
	}

	override onClose(): void {
		if (!this.applied) this.onCancel();
		this.contentEl.empty();
	}
}

/** A background of its own for a board: a color, a picture of the vault, or both. */
export const boardBackgroundModule = defineModule({
	id: "board-background",
	name: "boardBackground.name",
	description: "boardBackground.desc",
	group: "core",
	defaultEnabled: true,
	guests: true,
	defaultSettings: {},

	enable(ctx) {
		const { app, t } = ctx;
		const layers = new Map<CanvasLike, HTMLElement>();
		const draw = (canvas: CanvasLike, b: BoardBackground | undefined) => {
			let el = layers.get(canvas);
			if (!b) {
				el?.remove();
				layers.delete(canvas);
				return;
			}
			if (!el?.isConnected) {
				el = createDiv({ cls: "opc-board-background" });
				canvas.wrapperEl.prepend(el);
				layers.set(canvas, el);
			}
			el.style.backgroundColor = b.color ?? "";
			el.empty();
			const file = b.image ? app.vault.getAbstractFileByPath(b.image) : null;
			if (!(file instanceof TFile)) return;
			const pic = el.createDiv({ cls: `opc-board-picture mod-${b.fit ?? "cover"}` });
			pic.style.backgroundImage = `url("${app.vault.getResourcePath(file).replace(/["\\]/g, "\\$&")}")`;
			pic.style.opacity = String(b.opacity ?? 1);
		};
		const refresh = (canvas: CanvasLike) => draw(canvas, ctx.data.root(canvas).get().background);

		canvasCommand(ctx, { id: "set", name: t("boardBackground.command"), icon: "wallpaper", writable: true }, (canvas) =>
			new BackgroundModal(
				ctx,
				ctx.data.root(canvas).get().background ?? {},
				(b) => draw(canvas, b),
				(b) => {
					if (mutate(ctx, canvas, () => ctx.data.root(canvas).set({ background: b }))) ctx.events.emit("background-changed", canvas);
					refresh(canvas);
				},
				() => refresh(canvas),
			).open(),
		);
		ctx.on("data-load", refresh);
		ctx.on("history-apply", refresh);
		ctx.on("root-extra-change", refresh);
		// The picture moved: the board follows it.
		ctx.registerEvent(
			app.vault.on("rename", (file, oldPath) => {
				for (const canvas of ctx.canvases()) {
					const b = ctx.data.root(canvas).get().background;
					if (b?.image === oldPath && !canvas.readonly) ctx.data.root(canvas).set({ background: { ...b, image: file.path } }, { history: false });
				}
			}),
		);
		ctx.onCanvas((canvas) => {
			refresh(canvas);
			return () => draw(canvas, undefined);
		});
	},
});
