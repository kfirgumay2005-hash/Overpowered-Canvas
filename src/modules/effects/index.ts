import { setIcon, Setting, setTooltip } from "obsidian";
import { isEdge, isNode } from "../../core/canvas-ui";
import { defineModule } from "../../core/module";
import { CARD_EFFECTS, EDGE_FLOWS, type CardEffect, type EdgeFlow, type PartColors } from "../../data/schema";
import type { CanvasEdgeLike, CanvasNodeLike } from "../../internals/types";
import { showPicker, showPopover, type ChoiceAnchor, type PickerSection } from "../../ui/picker";
import { colorSwatches, toHex } from "../../ui/swatches";
import { common, mutate } from "../shared";
import { cleanColors, PARTS, setColors, type Effect } from "./colors";

interface EffectSettings {
	/** Cards glow under the pointer. */
	hover: boolean;
	/** The colors chosen last for each effect: the next card that gets it has them too. */
	colors: Partial<Record<Effect, PartColors>>;
}

/** How long the pointer rests on an effect before its colors are shown: on the way to them it may cross another. */
const POINT_MS = 140;

const ICONS: Record<CardEffect | EdgeFlow, string> = { glow: "sun", neon: "zap", shadow: "square-stack", glass: "gem", aurora: "rainbow", pulse: "activity", dots: "ellipsis", dashes: "chevrons-right" };
const SVG = "http://www.w3.org/2000/svg";

/** Looks for cards (glow, neon, deep shadow, glass, moving colors, pulse) and movement along edges. */
export const effectsModule = defineModule<EffectSettings>({
	id: "effects",
	name: "effects.name",
	description: "effects.desc",
	group: "nodes",
	defaultEnabled: true,
	guests: true,
	defaultSettings: { hover: false, colors: {} },
	sanitizeSettings: (raw) => ({ hover: (raw as Partial<EffectSettings> | null)?.hover === true, colors: cleanColors((raw as Partial<EffectSettings> | null)?.colors) }),

	enable(ctx) {
		const { t } = ctx;
		const flowOf = (edge: CanvasEdgeLike) => edge.lineGroupEl.querySelector<SVGPathElement>(":scope > path.opc-flow");
		const clearEdge = (edge: CanvasEdgeLike) => {
			flowOf(edge)?.remove();
			setColors(edge.lineGroupEl, undefined);
		};
		/** A second path over the edge's own line; it takes the line's shape each time that is drawn. */
		const follow = (edge: CanvasEdgeLike) => {
			const el = flowOf(edge);
			const d = edge.path?.display.getAttribute("d");
			if (el && d && el.getAttribute("d") !== d) el.setAttribute("d", d);
		};
		const drawEdge = (edge: CanvasEdgeLike, flow: EdgeFlow | undefined, colors?: PartColors) => {
			setColors(edge.lineGroupEl, flow && colors);
			if (!flow || !edge.path) return clearEdge(edge);
			let el = flowOf(edge);
			if (!el) {
				el = edge.lineGroupEl.doc.createElementNS(SVG, "path");
				edge.lineGroupEl.appendChild(el);
			}
			// With an arrow only at its start, the edge runs the other way.
			const back = edge.from.end === "arrow" && edge.to.end !== "arrow";
			el.setAttribute("class", `opc-flow mod-${flow}${back ? " is-back" : ""}`);
			follow(edge);
		};

		ctx.addMenuButton({
			id: "effects",
			icon: "blend",
			tooltip: () => t("effects.button"),
			order: 650,
			isVisible: (sel) => sel.length > 0,
			onClick: ({ canvas, selection, buttonEl }) => {
				const nodes = selection.filter(isNode);
				const edges = selection.filter(isEdge);
				const sections: PickerSection[] = [];
				if (nodes.length) {
					const now = common<CanvasNodeLike, string>(nodes, (n) => ctx.data.node(n).get().effect ?? "none");
					sections.push({ title: t("effects.cards"), columns: 7, items: [{ id: "card:none", label: t("effects.none"), icon: "ban", active: now === "none" }, ...CARD_EFFECTS.map((e) => ({ id: `card:${e}`, label: t(`effects.${e}`), icon: ICONS[e], active: now === e }))] });
				}
				if (edges.length) {
					const now = common<CanvasEdgeLike, string>(edges, (e) => ctx.data.edge(e).get().flow ?? "none");
					sections.push({ title: t("effects.edges"), columns: 7, items: [{ id: "edge:none", label: t("effects.none"), icon: "ban", active: now === "none" }, ...EDGE_FLOWS.map((e) => ({ id: `edge:${e}`, label: t(`effects.${e}`), icon: ICONS[e], active: now === e }))] });
				}
				const apply = (id: string, colors?: PartColors) => {
					const [what, value] = id.split(":") as ["card" | "edge", string];
					const own = value === "none" ? undefined : (colors ?? ctx.settings.colors[value as Effect]);
					const done = mutate(ctx, canvas, () => {
						if (what === "card") for (const n of nodes) ctx.data.node(n).set({ effect: value === "none" ? undefined : (value as CardEffect), effectColors: own && Object.keys(own).length ? own : undefined });
						else for (const e of edges) ctx.data.edge(e).set({ flow: value === "none" ? undefined : (value as EdgeFlow), flowColors: own && Object.keys(own).length ? own : undefined });
					});
					if (done) ctx.events.emit("effect-changed", canvas, what === "card" ? nodes.length : edges.length);
					return done;
				};
				// From the command palette the effects are a list, without colors.
				if ((buttonEl as ChoiceAnchor).opcChoose) return showPicker(buttonEl, sections, (id) => void apply(id));

				let flush = () => {};
				let waiting = 0;
				const win = buttonEl.win;
				showPopover(
					buttonEl,
					(el) => {
						for (const section of sections) {
							el.createDiv({ cls: "opc-picker-title", text: section.title });
							const grid = el.createDiv({ cls: "opc-picker-grid" });
							grid.style.setProperty("--opc-picker-columns", String(section.columns ?? 6));
							const under = el.createDiv({ cls: "opc-effect-colors" });
							const buttons = new Map<string, HTMLElement>();
							let shown: string | null = null;
							const mark = (id: string) => {
								for (const [other, b] of buttons) {
									b.toggleClass("is-active", other === id);
									b.setAttribute("aria-checked", String(other === id));
								}
							};
							/** The colors of one effect, under the row of effects. */
							const colorsOf = (id: string, again = false) => {
								if (shown === id && !again) return;
								flush();
								flush = () => {};
								shown = id;
								under.empty();
								for (const [other, b] of buttons) b.toggleClass("is-pointed", other === id);
								const [what, value] = id.split(":") as ["card" | "edge", string];
								if (value === "none") return void under.createDiv({ cls: "opc-effect-hint", text: t("effects.colors.hint") });
								const effect = value as Effect;
								const items = what === "card" ? nodes.map((n) => ({ el: n.nodeEl as HTMLElement | SVGElement, now: ctx.data.node(n).get().effect as Effect | undefined, colors: ctx.data.node(n).get().effectColors })) : edges.map((e) => ({ el: e.lineGroupEl as HTMLElement | SVGElement, now: ctx.data.edge(e).get().flow as Effect | undefined, colors: ctx.data.edge(e).get().flowColors }));
								const first = items[0]!;
								let colors: PartColors = { ...(first.now === effect ? first.colors : ctx.settings.colors[effect]) };
								under.createDiv({ cls: "opc-picker-title", text: t("effects.colors", { effect: t(`effects.${effect}`) }) });
								const save = (next: PartColors) => {
									colors = next;
									void ctx.updateSettings({ colors: { ...ctx.settings.colors, [effect]: Object.keys(next).length ? next : undefined } });
									if (apply(id, next)) mark(id);
								};
								flush = colorSwatches(
									under,
									PARTS[effect].map((part, i) => ({ id: String(i + 1), label: part.name === "color" ? String(i + 1) : t(`effects.part.${part.name}`), color: colors[String(i + 1) as keyof PartColors] ?? toHex(part.css, first.el) })),
									{
										// Seen at once on what already has this effect.
										preview: (part, color) => items.forEach((x) => x.now === effect && x.el.style.setProperty(`--opc-fx${part}`, color)),
										commit: (part, color) => save({ ...colors, [part]: color }),
										reset: {
											label: t("effects.colors.reset"),
											run: () => {
												save({});
												colorsOf(id, true);
											},
										},
									},
								);
							};
							for (const item of section.items) {
								const b = grid.createEl("button", { cls: "opc-picker-item clickable-icon", attr: { role: "menuitemradio", "data-id": item.id } });
								setIcon(b, item.icon ?? "");
								setTooltip(b, item.label, { placement: "top" });
								b.addEventListener("click", () => {
									win.clearTimeout(waiting);
									if (apply(item.id)) mark(item.id);
									colorsOf(item.id, true);
								});
								b.addEventListener("pointerenter", (evt) => {
									win.clearTimeout(waiting);
									if (evt.pointerType !== "touch") waiting = win.setTimeout(() => colorsOf(item.id), POINT_MS);
								});
								b.addEventListener("pointerleave", () => win.clearTimeout(waiting));
								b.addEventListener("focus", () => b.matches(":focus-visible") && colorsOf(item.id));
								buttons.set(item.id, b);
							}
							const now = section.items.find((x) => x.active) ?? section.items[0]!;
							mark(section.items.some((x) => x.active) ? now.id : "");
							colorsOf(now.id);
						}
					},
					() => {
						win.clearTimeout(waiting);
						flush();
					},
				);
			},
		});

		const hover = () => activeDocument.body.toggleClass("opc-hover-glow", ctx.settings.hover);
		hover();
		ctx.onSettingsChange(hover);
		ctx.register(() => activeDocument.body.removeClass("opc-hover-glow"));
		ctx.on("edge-path", follow);
		ctx.decorateNodes({
			apply: (node, extra) => {
				if (extra.effect) node.nodeEl.setAttribute("data-opc-effect", extra.effect);
				else node.nodeEl.removeAttribute("data-opc-effect");
				setColors(node.nodeEl, extra.effect && extra.effectColors);
			},
			clear: (node) => {
				node.nodeEl.removeAttribute("data-opc-effect");
				setColors(node.nodeEl, undefined);
			},
		});
		ctx.decorateEdges({ apply: (edge, extra) => drawEdge(edge, extra.flow, extra.flowColors), clear: clearEdge });
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("effects.hover.name"))
			.setDesc(ctx.t("effects.hover.desc"))
			.addToggle((x) => x.setValue(ctx.settings.hover).onChange((v) => void ctx.updateSettings({ hover: v })));
	},
});
