import { setIcon, setTooltip } from "obsidian";
import { defineModule } from "../../core/module";
import type { SavedView } from "../../data/schema";
import type { CanvasLike } from "../../internals/types";
import { ChoiceModal } from "../../ui/choice-modal";
import { showPopover } from "../../ui/picker";
import { TextPromptModal } from "../../ui/text-prompt";
import { pagesHost } from "../pages/api";
import { canvasCommand, mutate, randomId, sideButton } from "../shared";

/** Named places of a board (page, position and zoom), kept in the file. */
export const savedViewsModule = defineModule({
	id: "saved-views",
	name: "savedViews.name",
	description: "savedViews.desc",
	group: "navigation",
	defaultEnabled: true,
	defaultSettings: {},

	enable(ctx) {
		const { t } = ctx;
		const list = (canvas: CanvasLike): SavedView[] => [...(ctx.data.root(canvas).get().views ?? [])];
		const save = (canvas: CanvasLike, views: SavedView[]) => mutate(ctx, canvas, () => ctx.data.root(canvas).set({ views: views.length ? views : undefined }));
		const here = (canvas: CanvasLike) => {
			const page = pagesHost.api?.current(canvas);
			return { x: Math.round(canvas.tx), y: Math.round(canvas.ty), zoom: Math.round(canvas.tZoom * 1000) / 1000, ...(page ? { page } : {}) };
		};
		const go = (canvas: CanvasLike, view: SavedView) => {
			const api = pagesHost.api;
			if (api && api.current(canvas) !== (view.page ?? "")) api.show(canvas, view.page ?? "");
			canvas.tx = view.x;
			canvas.ty = view.y;
			canvas.tZoom = view.zoom;
			canvas.zoomCenter = null;
			canvas.markViewportChanged();
			ctx.events.emit("view-opened", canvas, view.name);
		};
		const add = (canvas: CanvasLike) => {
			const at = here(canvas);
			new TextPromptModal(ctx.app, t, { title: t("savedViews.save"), placeholder: t("savedViews.namePlaceholder"), value: t("savedViews.defaultName", { n: list(canvas).length + 1 }) }, (name) => {
				if (save(canvas, [...list(canvas), { id: randomId(8), name, ...at }])) ctx.events.emit("view-saved", canvas, name);
			}).open();
		};

		const panel = (canvas: CanvasLike, anchor: HTMLElement) =>
			showPopover(anchor, (el, close) => {
				el.addClass("opc-views");
				const draw = () => {
					el.empty();
					const views = list(canvas);
					if (!views.length) el.createDiv({ cls: "opc-views-none", text: t("savedViews.none") });
					for (const view of views) {
						const row = el.createDiv({ cls: "opc-views-row" });
						row.createEl("button", { cls: "opc-views-name", text: view.name, attr: { dir: "auto", "data-view": view.id } }).addEventListener("click", () => {
							close();
							go(canvas, view);
						});
						if (canvas.readonly) continue;
						const tool = (icon: string, label: string, run: () => void) => {
							const b = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": label } });
							setIcon(b, icon);
							setTooltip(b, label);
							b.addEventListener("click", run);
						};
						const replace = (patch: Partial<SavedView> | null) => {
							save(canvas, list(canvas).flatMap((v) => (v.id !== view.id ? [v] : patch ? [{ ...v, ...patch }] : [])));
							draw();
						};
						tool("pencil", t("savedViews.rename"), () => {
							close();
							new TextPromptModal(ctx.app, t, { title: t("savedViews.rename"), value: view.name }, (name) => replace({ name })).open();
						});
						tool("scan-eye", t("savedViews.update"), () => replace({ page: undefined, ...here(canvas) }));
						tool("trash-2", t("savedViews.delete"), () => replace(null));
					}
					if (canvas.readonly) return;
					el.createEl("button", { cls: "opc-views-add", text: t("savedViews.save") }).addEventListener("click", () => {
						close();
						add(canvas);
					});
				};
				draw();
			});

		canvasCommand(ctx, { id: "save", name: t("savedViews.save"), icon: "bookmark-plus", writable: true }, add);
		canvasCommand(ctx, { id: "open", name: t("savedViews.open"), icon: "bookmark", can: (c) => list(c).length > 0 }, (canvas) => {
			const views = list(canvas);
			new ChoiceModal(ctx.app, t("savedViews.open"), views.map((v) => ({ id: v.id, label: v.name, icon: "bookmark" })), (id) => {
				const view = views.find((v) => v.id === id);
				if (view) go(canvas, view);
			}).open();
		});
		ctx.onCanvas((canvas) => sideButton(canvas, "opc-saved-views-control", "bookmark", t("savedViews.name"), (el) => panel(canvas, el)));
	},
});
