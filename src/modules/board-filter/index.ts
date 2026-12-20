import { debounce, getAllTags, setIcon, setTooltip, Setting, TFile } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { joinTopLane, LANE_RANK } from "../../ui/top-lane";
import { cssColor } from "../minimap/logic";
import { canvasCommand, nodeType, selectedNodes, sideButton } from "../shared";
import { isEmpty, keptBy, tagsInText, type FilterCard, type FilterSpec } from "./logic";

interface FilterSettings {
	/** What happens to the cards the filter leaves out. */
	others: "dim" | "hide";
}

const DIM = "opc-filter-dim";
const HIDE = "opc-filter-hidden";

type Ctx = ModuleContext<FilterSettings>;

/** The bar of one board: choose colors and tags, or the selected cards with what they link to. Never saved in the file. */
class FilterBar {
	private readonly el: HTMLElement;
	private readonly chips: HTMLElement;
	private readonly count: HTMLElement;
	private spec: { colors: string[]; tags: string[]; around?: string[] } = { colors: [], tags: [] };
	private shown = "";

	constructor(
		private readonly ctx: Ctx,
		private readonly canvas: CanvasLike,
		private readonly onClose: () => void,
	) {
		const { t } = ctx;
		this.el = canvas.wrapperEl.createDiv({ cls: "opc-filter-bar", attr: { role: "toolbar", "aria-label": t("boardFilter.name") } });
		this.chips = this.el.createDiv({ cls: "opc-filter-chips" });
		this.count = this.el.createSpan({ cls: "opc-filter-count", attr: { dir: "auto" } });
		const button = (icon: string, label: string, cls: string, run: () => void) => {
			const b = this.el.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label } });
			setIcon(b, icon);
			setTooltip(b, label);
			b.addEventListener("click", run);
		};
		button("eraser", t("boardFilter.clear"), "opc-filter-clear", () => this.set({ colors: [], tags: [], around: undefined }));
		button("x", t("boardFilter.close"), "opc-filter-close", () => this.close());
		for (const type of ["pointerdown", "wheel", "dblclick"] as const) this.el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
		joinTopLane(canvas.wrapperEl, this.el, LANE_RANK.search);
		this.refresh();
	}

	close(): void {
		this.spec = { colors: [], tags: [] };
		this.el.remove();
		this.mark(null);
		this.onClose();
	}

	around(ids: string[]): void {
		this.set({ around: ids.length ? ids : undefined });
	}

	private set(patch: Partial<typeof this.spec>): void {
		this.spec = { ...this.spec, ...patch };
		this.refresh();
		this.ctx.events.emit("board-filtered", this.canvas, this.filter());
	}

	private filter(): FilterSpec {
		return this.spec;
	}

	private tagsOf(node: CanvasNodeLike): string[] {
		const type = nodeType(node);
		if (type === "text") return tagsInText(node.text ?? "");
		if (type !== "file" || !(node.file instanceof TFile)) return [];
		const cache = this.ctx.app.metadataCache.getFileCache(node.file);
		return cache ? (getAllTags(cache) ?? []).map((x) => x.replace(/^#/, "")) : [];
	}

	private cards(): FilterCard[] {
		const nodes = [...this.canvas.nodes.values()];
		const groups = nodes.filter((n) => nodeType(n) === "group");
		return nodes.map((n) => ({
			id: n.id,
			color: n.color,
			tags: this.tagsOf(n),
			group: nodeType(n) === "group",
			inside: groups.filter((g) => g !== n && n.x >= g.x && n.y >= g.y && n.x + n.width <= g.x + g.width && n.y + n.height <= g.y + g.height).map((g) => g.id),
		}));
	}

	/** Draws the choices the board offers now and applies the filter. */
	refresh(): void {
		const cards = this.cards();
		this.drawChips(cards);
		if (isEmpty(this.spec)) {
			this.count.setText("");
			this.mark(null);
			return;
		}
		const edges = [...this.canvas.edges.values()].map((e) => ({ from: e.from.node.id, to: e.to.node.id }));
		const kept = keptBy(this.filter(), cards, edges);
		this.count.setText(this.ctx.t("boardFilter.count", { count: kept.size, total: cards.length }));
		this.mark(kept);
	}

	private drawChips(cards: FilterCard[]): void {
		const { t } = this.ctx;
		const colors = [...new Set(cards.map((c) => c.color))].filter(Boolean).sort();
		const tags = [...new Set(cards.flatMap((c) => c.tags))].sort((a, b) => a.localeCompare(b));
		const key = JSON.stringify([colors, tags, this.spec]);
		if (key === this.shown) return;
		this.shown = key;
		this.chips.empty();
		const body = getComputedStyle(this.canvas.wrapperEl.doc.body);
		const presets = Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [String(i), body.getPropertyValue(`--canvas-color-${i}`)]));
		const chip = (cls: string, label: string, on: boolean, run: () => void) => {
			const b = this.chips.createEl("button", { cls: `opc-filter-chip ${cls}`, attr: { "aria-label": label, "aria-pressed": String(on) } });
			b.toggleClass("is-active", on);
			b.addEventListener("click", run);
			return b;
		};
		const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
		for (const c of colors) {
			const b = chip("mod-color", t("boardFilter.color", { color: c }), this.spec.colors.includes(c), () => this.set({ colors: toggle(this.spec.colors, c) }));
			b.setAttr("data-color", c);
			b.style.setProperty("--opc-chip-color", cssColor(c, presets) ?? "var(--text-muted)");
		}
		for (const tag of tags) chip("mod-tag", `#${tag}`, this.spec.tags.includes(tag), () => this.set({ tags: toggle(this.spec.tags, tag) })).createSpan({ text: `#${tag}`, attr: { dir: "auto" } });
		const linked = chip("mod-linked", t("boardFilter.linked"), !!this.spec.around, () => this.around(this.spec.around ? [] : selectedNodes(this.canvas).map((n) => n.id)));
		linked.setText(t("boardFilter.linked"));
	}

	private mark(kept: ReadonlySet<string> | null): void {
		const hide = this.ctx.settings.others === "hide";
		const apply = (el: Element | undefined, out: boolean) => {
			el?.classList.toggle(DIM, out && !hide);
			el?.classList.toggle(HIDE, out && hide);
		};
		for (const n of this.canvas.nodes.values()) apply(n.nodeEl, !!kept && !kept.has(n.id));
		for (const e of this.canvas.edges.values()) {
			const out = !!kept && !(kept.has(e.from.node.id) && kept.has(e.to.node.id));
			apply(e.lineGroupEl, out);
			apply(e.lineEndGroupEl, out);
			apply(e.labelElement?.wrapperEl, out);
		}
	}
}

/** Show only cards of some colors or tags, or what the selected cards are linked to; the rest is dimmed or hidden. */
export const boardFilterModule = defineModule<FilterSettings>({
	id: "board-filter",
	name: "boardFilter.name",
	description: "boardFilter.desc",
	group: "navigation",
	defaultEnabled: true,
	defaultSettings: { others: "dim" },
	sanitizeSettings: (raw, defaults) => ({ others: (raw as Partial<FilterSettings> | null)?.others === "hide" ? "hide" : defaults.others }),

	enable(ctx) {
		const bars = new Map<CanvasLike, FilterBar>();
		const open = (canvas: CanvasLike): FilterBar => {
			let bar = bars.get(canvas);
			if (!bar) bars.set(canvas, (bar = new FilterBar(ctx, canvas, () => bars.delete(canvas))));
			return bar;
		};
		const toggle = (canvas: CanvasLike) => {
			const bar = bars.get(canvas);
			if (bar) bar.close();
			else open(canvas);
		};
		const refresh = debounce(() => bars.forEach((b) => b.refresh()), 150, true);
		const changed = (item: { canvas: CanvasLike }) => bars.has(item.canvas) && refresh();
		for (const hook of ["node-added", "node-removed", "node-set-data", "node-moved"] as const) ctx.on(hook, changed);
		for (const hook of ["edge-added", "edge-removed", "edge-set-data"] as const) ctx.on(hook, changed);
		ctx.on("data-load", (canvas) => bars.has(canvas) && refresh());
		ctx.registerEvent(ctx.app.metadataCache.on("changed", () => bars.size && refresh()));
		ctx.onSettingsChange(() => bars.forEach((b) => b.refresh()));

		canvasCommand(ctx, { id: "toggle", name: ctx.t("boardFilter.command"), icon: "filter" }, toggle);
		canvasCommand(ctx, { id: "linked", name: ctx.t("boardFilter.linkedCommand"), icon: "filter", can: (c) => selectedNodes(c).length > 0 }, (c) => open(c).around(selectedNodes(c).map((n) => n.id)));
		ctx.onNodeMenu((menu, node) => menu.addItem((i) => i.setSection("action").setTitle(ctx.t("boardFilter.linkedCommand")).setIcon("filter").onClick(() => open(node.canvas).around([node.id]))));

		ctx.onCanvas((canvas) => {
			const remove = sideButton(canvas, "opc-board-filter-control", "filter", ctx.t("boardFilter.command"), () => toggle(canvas));
			return () => {
				remove();
				bars.get(canvas)?.close();
			};
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("boardFilter.others.name"))
			.setDesc(ctx.t("boardFilter.others.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ dim: ctx.t("boardFilter.others.dim"), hide: ctx.t("boardFilter.others.hide") })
					.setValue(ctx.settings.others)
					.onChange((v) => void ctx.updateSettings({ others: v as FilterSettings["others"] })),
			);
	},
});
