import { Setting } from "obsidian";
import { isEdge, isNode } from "../../core/canvas-ui";
import { defineModule } from "../../core/module";
import { CARD_EFFECTS, EDGE_FLOWS, type CardEffect, type EdgeFlow } from "../../data/schema";
import type { CanvasEdgeLike, CanvasNodeLike } from "../../internals/types";
import { showPicker, type PickerSection } from "../../ui/picker";
import { common, mutate } from "../shared";

interface EffectSettings {
	/** Cards glow under the pointer. */
	hover: boolean;
}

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
	defaultSettings: { hover: false },
	sanitizeSettings: (raw) => ({ hover: (raw as Partial<EffectSettings> | null)?.hover === true }),

	enable(ctx) {
		const { t } = ctx;
		const flowOf = (edge: CanvasEdgeLike) => edge.lineGroupEl.querySelector<SVGPathElement>(":scope > path.opc-flow");
		const clearEdge = (edge: CanvasEdgeLike) => flowOf(edge)?.remove();
		/** A second path over the edge's own line; it takes the line's shape each time that is drawn. */
		const follow = (edge: CanvasEdgeLike) => {
			const el = flowOf(edge);
			const d = edge.path?.display.getAttribute("d");
			if (el && d && el.getAttribute("d") !== d) el.setAttribute("d", d);
		};
		const drawEdge = (edge: CanvasEdgeLike, flow: EdgeFlow | undefined) => {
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
			icon: "sparkles",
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
				showPicker(buttonEl, sections, (id) => {
					const [what, value] = id.split(":") as ["card" | "edge", string];
					const done = mutate(ctx, canvas, () => {
						if (what === "card") for (const n of nodes) ctx.data.node(n).set({ effect: value === "none" ? undefined : (value as CardEffect) });
						else for (const e of edges) ctx.data.edge(e).set({ flow: value === "none" ? undefined : (value as EdgeFlow) });
					});
					if (done) ctx.events.emit("effect-changed", canvas, what === "card" ? nodes.length : edges.length);
				});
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
			},
			clear: (node) => node.nodeEl.removeAttribute("data-opc-effect"),
		});
		ctx.decorateEdges({ apply: (edge, extra) => drawEdge(edge, extra.flow), clear: clearEdge });
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("effects.hover.name"))
			.setDesc(ctx.t("effects.hover.desc"))
			.addToggle((x) => x.setValue(ctx.settings.hover).onChange((v) => void ctx.updateSettings({ hover: v })));
	},
});
