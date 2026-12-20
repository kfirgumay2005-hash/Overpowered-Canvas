import { Notice, requestUrl, Setting } from "obsidian";
import { defineModule } from "../../core/module";
import type { LinkPreview } from "../../data/schema";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { mutate, nodeType, onlyNodes } from "../shared";
import { hostOf, readPreview } from "./logic";

interface PreviewSettings {
	/** New web page cards become previews by themselves. */
	auto: boolean;
}

const urlOf = (node: CanvasNodeLike) => String((node as unknown as { url?: string }).url ?? "");
const isPage = (node: CanvasNodeLike) => nodeType(node) === "link" && /^https?:/i.test(urlOf(node));

/** The title, text and picture of a web page in its card, instead of the live page (which stays one press away). */
export const linkPreviewsModule = defineModule<PreviewSettings>({
	id: "link-previews",
	name: "linkPreviews.name",
	description: "linkPreviews.desc",
	group: "nodes",
	defaultEnabled: true,
	defaultSettings: { auto: false },
	sanitizeSettings: (raw) => ({ auto: (raw as Partial<PreviewSettings> | null)?.auto === true }),

	enable(ctx) {
		const { t } = ctx;
		const shown = new WeakMap<CanvasNodeLike, string>();

		const clear = (node: CanvasNodeLike) => {
			shown.delete(node);
			node.nodeEl.removeClass("opc-has-preview");
			node.nodeEl.querySelector(".opc-link-preview")?.remove();
		};
		const render = (node: CanvasNodeLike, p: LinkPreview | undefined) => {
			if (!p || !isPage(node)) return clear(node);
			const key = JSON.stringify([p, urlOf(node)]);
			const host = node.containerEl ?? node.nodeEl;
			if (shown.get(node) === key && host.querySelector(":scope > .opc-link-preview")) return;
			clear(node);
			shown.set(node, key);
			node.nodeEl.addClass("opc-has-preview");
			const el = host.createDiv({ cls: "opc-link-preview" });
			if (p.image) {
				const img = el.createEl("img", { attr: { src: p.image, alt: "", loading: "lazy", draggable: "false", referrerpolicy: "no-referrer" } });
				img.addEventListener("error", () => img.remove());
			}
			const body = el.createDiv({ cls: "opc-link-preview-body" });
			const title = body.createEl("a", { cls: "opc-link-preview-title external-link", text: p.title, href: urlOf(node), attr: { dir: "auto", target: "_blank", rel: "noopener" } });
			title.draggable = false;
			if (p.description) body.createDiv({ cls: "opc-link-preview-text", text: p.description, attr: { dir: "auto" } });
			body.createDiv({ cls: "opc-link-preview-site", text: p.site ?? hostOf(urlOf(node)) });
		};

		/** Reads the page of each card; returns how many gave a preview. */
		const fetchAll = async (canvas: CanvasLike, nodes: CanvasNodeLike[], quiet: boolean) => {
			const found = new Map<CanvasNodeLike, LinkPreview>();
			await Promise.all(
				nodes.map(async (n) => {
					const url = urlOf(n);
					try {
						const res = await requestUrl({ url, throw: false });
						const p = res.status < 400 && /html/i.test(res.headers["content-type"] ?? "html") ? readPreview(res.text, url) : null;
						if (p) found.set(n, p);
					} catch {
						// Offline, or the site refused: the live page stays.
					}
				}),
			);
			const live = [...found].filter(([n]) => canvas.nodes.get(n.id) === n);
			if (live.length) mutate(ctx, canvas, () => live.forEach(([n, p]) => ctx.data.node(n).set({ preview: p })));
			live.forEach(([n]) => ctx.events.emit("link-preview-changed", canvas, n, true));
			if (!quiet && live.length < nodes.length) new Notice(t("linkPreviews.failed", { count: nodes.length - live.length }));
		};
		const pages = (sel: Parameters<typeof onlyNodes>[0]) => {
			const nodes = onlyNodes(sel);
			return nodes?.every(isPage) ? nodes : null;
		};
		const has = (n: CanvasNodeLike) => !!ctx.data.node(n).get().preview;

		ctx.addMenuButton({
			id: "link-preview",
			icon: "newspaper",
			tooltip: () => t("linkPreviews.toggle"),
			order: 630,
			isVisible: (sel) => !!pages(sel),
			isActive: (sel) => !!pages(sel)?.every(has),
			onClick: ({ canvas, selection }) => {
				const nodes = pages(selection);
				if (!nodes) return;
				if (nodes.every(has)) {
					mutate(ctx, canvas, () => nodes.forEach((n) => ctx.data.node(n).set({ preview: undefined })));
					nodes.forEach((n) => ctx.events.emit("link-preview-changed", canvas, n, false));
				} else void fetchAll(canvas, nodes.filter((n) => !has(n)), false);
			},
		});

		// New cards only: cards of a board being loaded, or of an undo, are left as they are.
		const loading = new WeakMap<CanvasLike, number>();
		const quietFor = (canvas: CanvasLike) => loading.set(canvas, Date.now() + 1500);
		ctx.on("data-load", quietFor);
		ctx.on("history-apply", quietFor);
		ctx.on("node-added", (node) => {
			if (!ctx.settings.auto || nodeType(node) !== "link" || (loading.get(node.canvas) ?? 0) > Date.now()) return;
			// The card gets its address and data after it is added.
			window.setTimeout(() => {
				if (node.canvas.nodes.get(node.id) === node && !node.canvas.readonly && isPage(node) && !has(node)) void fetchAll(node.canvas, [node], true);
			}, 50);
		});
		ctx.onCanvas((canvas) => void quietFor(canvas));
		ctx.decorateNodes({ apply: (node, extra) => render(node, extra.preview), clear });
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("linkPreviews.auto.name"))
			.setDesc(ctx.t("linkPreviews.auto.desc"))
			.addToggle((x) => x.setValue(ctx.settings.auto).onChange((v) => void ctx.updateSettings({ auto: v })));
	},
});
