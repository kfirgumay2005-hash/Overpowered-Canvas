import { Setting } from "obsidian";
import { defineModule } from "../../core/module";
import { EDGE_ROUTES, type EdgeRoute, type OpcEdge } from "../../data/schema";
import { arrowAngle, anchor, astarRoute, NORMALS, orthogonalRoute, pointAlong, polylinePath, trim, wireRoute, type Box, type P } from "../../geometry/routing";
import type { I18nKey } from "../../i18n";
import type { CanvasEdgeLike, CanvasLike } from "../../internals/types";
import { pinOf } from "../circuits/pins";
import { showPicker } from "../../ui/picker";
import { common, mutate, nodeType, onlyEdges } from "../shared";

interface RoutingSettings {
	defaultRoute: EdgeRoute;
	cornerRadius: number;
}

/** Gap the core leaves between the path and a node side when an arrowhead is drawn there. */
const ARROW_GAP = 7;

const ROUTE_ICONS: Record<EdgeRoute, string> = { bezier: "spline", straight: "minus", orthogonal: "corner-down-right", astar: "route" };

/** The live default route, for modules that build on routing (edge editing). */
export const routingState: { defaultRoute: EdgeRoute } = { defaultRoute: "bezier" };

export interface RoutedPath {
	points: P[];
	d: string;
}

/** Polyline for an edge, or null to keep the core bezier. */
export function routeEdge(edge: CanvasEdgeLike, extra: Readonly<OpcEdge>, defaultRoute: EdgeRoute, radius: number): RoutedPath | null {
	const route = extra.route ?? defaultRoute;
	const fromBox = edge.from.node.getBBox();
	const toBox = edge.to.node.getBBox();
	// On a circuit symbol a wire ends on its pin, not in the middle of a side.
	const from = pinOf(edge.from.node, extra.pins?.from);
	const to = pinOf(edge.to.node, extra.pins?.to);
	const a = from ?? anchor(fromBox, edge.from.side);
	const b = to ?? anchor(toBox, edge.to.side);
	const sideA = from?.side ?? edge.from.side;
	const sideB = to?.side ?? edge.to.side;
	let points: P[] | null = null;
	let r = 0;
	if (extra.waypoints?.length) {
		points = [a, ...extra.waypoints.map(([x, y]) => ({ x, y })), b];
	} else if (route === "straight") {
		points = [a, b];
	} else if (route === "orthogonal") {
		// Wires have square corners, like in any circuit diagram.
		points = from || to ? wireRoute(a, sideA, b, sideB, [...(from?.free ? [] : [fromBox]), ...(to?.free ? [] : [toBox])], 20, { a: from?.free, b: to?.free }) : orthogonalRoute(a, sideA, b, sideB, [fromBox, toBox]);
		r = from || to ? 0 : radius;
	} else if (route === "astar") {
		points = astarRoute(a, sideA, b, sideB, obstaclesFor(edge.canvas, fromBox, toBox)) ?? orthogonalRoute(a, sideA, b, sideB, [fromBox, toBox]);
		r = radius;
	}
	if (!points) return null;
	const shown = trim(points, edge.fromLineEnd ? ARROW_GAP : 0, edge.toLineEnd ? ARROW_GAP : 0);
	return { points, d: polylinePath(shown, r) };
}

function obstaclesFor(canvas: CanvasLike, a: Box, b: Box): Box[] {
	const area: Box = {
		minX: Math.min(a.minX, b.minX) - 400,
		minY: Math.min(a.minY, b.minY) - 400,
		maxX: Math.max(a.maxX, b.maxX) + 400,
		maxY: Math.max(a.maxY, b.maxY) + 400,
	};
	return canvas.getIntersectingNodes(area).filter((n) => nodeType(n) !== "group").map((n) => n.getBBox());
}

export function cubicAt(t: number, bz: NonNullable<CanvasEdgeLike["bezier"]>): P {
	const u = 1 - t;
	return {
		x: u * u * u * bz.from.x + 3 * t * u * u * bz.cp1.x + 3 * t * t * u * bz.cp2.x + t * t * t * bz.to.x,
		y: u * u * u * bz.from.y + 3 * t * u * u * bz.cp1.y + 3 * t * t * u * bz.cp2.y + t * t * t * bz.to.y,
	};
}

/** The core's kind of curve between pins; null when no end is on one. */
function pinCurve(edge: CanvasEdgeLike, extra: Readonly<OpcEdge>): NonNullable<CanvasEdgeLike["bezier"]> | null {
	const from = pinOf(edge.from.node, extra.pins?.from);
	const to = pinOf(edge.to.node, extra.pins?.to);
	if (!from && !to) return null;
	const end = (pin: typeof from, which: "from" | "to") => pin ?? { ...anchor(edge[which].node.getBBox(), edge[which].side), side: edge[which].side };
	const a = end(from, "from");
	const b = end(to, "to");
	const reach = Math.max(40, Math.min(150, Math.hypot(a.x - b.x, a.y - b.y) / 2));
	const out = (p: typeof a, by: number): P => ({ x: p.x + NORMALS[p.side].x * by, y: p.y + NORMALS[p.side].y * by });
	const cp1 = out(a, reach);
	const cp2 = out(b, reach);
	const s = out(a, edge.fromLineEnd ? ARROW_GAP : 0);
	const e = out(b, edge.toLineEnd ? ARROW_GAP : 0);
	return { from: { x: a.x, y: a.y }, to: { x: b.x, y: b.y }, cp1, cp2, path: `M${s.x} ${s.y} C${cp1.x} ${cp1.y} ${cp2.x} ${cp2.y} ${e.x} ${e.y}` };
}

/** Pathfinding modes: bezier (core), straight, orthogonal and A* (routes around cards). */
export const edgeRoutingModule = defineModule<RoutingSettings>({
	id: "edge-routing",
	name: "edgeRouting.name",
	description: "edgeRouting.desc",
	group: "edges",
	defaultEnabled: true,
	guests: true,
	defaultSettings: { defaultRoute: "bezier", cornerRadius: 8 },
	overlapsWith: ["advanced-canvas"],
	sanitizeSettings: (raw, defaults) => {
		const r = (raw ?? {}) as Partial<RoutingSettings>;
		return {
			defaultRoute: EDGE_ROUTES.includes(r.defaultRoute as EdgeRoute) ? (r.defaultRoute as EdgeRoute) : defaults.defaultRoute,
			cornerRadius: typeof r.cornerRadius === "number" && r.cornerRadius >= 0 && r.cornerRadius <= 40 ? r.cornerRadius : defaults.cornerRadius,
		};
	},

	enable(ctx) {
		const routed = new WeakSet<CanvasEdgeLike>();

		ctx.on("edge-path", (edge) => {
			if (!edge.path) return;
			const extra = ctx.data.edge(edge).get();
			const placeEnd = (end: { el: SVGGElement } | null | undefined, tip: P, toward: P) => {
				if (end) end.el.style.transform = `translate(${tip.x}px, ${tip.y}px) rotate(${arrowAngle(tip, toward)}deg)`;
			};
			const result = routeEdge(edge, extra, ctx.settings.defaultRoute, ctx.settings.cornerRadius);
			if (result) {
				routed.add(edge);
				edge.path.display.setAttribute("d", result.d);
				edge.path.interaction.setAttribute("d", result.d);
				const pts = result.points;
				placeEnd(edge.fromLineEnd, pts[0]!, pts[1]!);
				placeEnd(edge.toLineEnd, pts[pts.length - 1]!, pts[pts.length - 2]!);
				const mid = pointAlong(pts, extra.labelT ?? 0.5).point;
				edge.bezier = { from: mid, to: mid, cp1: mid, cp2: mid, path: result.d };
				return;
			}
			const curve = pinCurve(edge, extra);
			if (curve) {
				edge.bezier = curve;
				edge.path.display.setAttribute("d", curve.path);
				edge.path.interaction.setAttribute("d", curve.path);
				placeEnd(edge.fromLineEnd, curve.from, curve.cp1);
				placeEnd(edge.toLineEnd, curve.to, curve.cp2);
			}
			if (extra.labelT !== undefined && edge.bezier) {
				// Bezier route with a moved label: getCenter() evaluates the bezier at 0.5.
				const p = cubicAt(extra.labelT, edge.bezier);
				edge.bezier = { ...edge.bezier, from: p, to: p, cp1: p, cp2: p };
			} else routed.delete(edge);
		});

		// The core draws an edge only when its box is in view. A wire on a tall chip, or a line with far
		// bends, can be in view when the box between the middles of the sides is not.
		ctx.intercept("edge-bbox", (edge) => {
			const extra = ctx.data.edge(edge).get();
			if (!extra.pins && !extra.waypoints) return undefined;
			const curve = pinCurve(edge, extra);
			const points = routeEdge(edge, extra, ctx.settings.defaultRoute, 0)?.points ?? (curve && [curve.from, curve.cp1, curve.cp2, curve.to]);
			if (!points) return undefined;
			const xs = points.map((p) => p.x);
			const ys = points.map((p) => p.y);
			return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
		});

		// Settings or module changes: recompute every edge, and where the core looks for it.
		const rerouteAll = () => {
			for (const canvas of ctx.canvases()) for (const edge of canvas.edges.values()) canvas.markMoved(edge);
		};
		routingState.defaultRoute = ctx.settings.defaultRoute;
		rerouteAll();
		ctx.onSettingsChange(() => {
			routingState.defaultRoute = ctx.settings.defaultRoute;
			rerouteAll();
		});
		ctx.register(() => (routingState.defaultRoute = "bezier"));
		// After the hooks are gone, let the core redraw its own paths.
		ctx.register(() => window.setTimeout(rerouteAll));

		ctx.addMenuButton({
			id: "edge-route",
			icon: (selection) => {
				const edges = onlyEdges(selection) ?? [];
				const current = common(edges, (e) => ctx.data.edge(e).get().route ?? ctx.settings.defaultRoute) ?? "bezier";
				return ROUTE_ICONS[current];
			},
			tooltip: () => ctx.t("edgeRouting.button"),
			order: 22,
			isVisible: (selection) => !!onlyEdges(selection),
			onClick: ({ canvas, selection, buttonEl }) => {
				const edges = onlyEdges(selection) ?? [];
				const current = common(edges, (e) => ctx.data.edge(e).get().route ?? ctx.settings.defaultRoute);
				showPicker(
					buttonEl,
					[{ items: EDGE_ROUTES.map((route) => ({ id: route, label: ctx.t(`edgeRouting.${route}` as I18nKey), icon: ROUTE_ICONS[route], active: current === route })), columns: 4 }],
					(id) => {
						mutate(ctx, canvas, () => {
							for (const edge of edges) {
								// Picking a route discards manual bend points, which would override it.
								ctx.data.edge(edge).set({ route: id as EdgeRoute, waypoints: undefined });
								canvas.markDirty(edge);
							}
						});
						canvas.menu.render(true);
					},
				);
			},
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("edgeRouting.default.name"))
			.setDesc(ctx.t("edgeRouting.default.desc"))
			.addDropdown((d) => {
				for (const route of EDGE_ROUTES) d.addOption(route, ctx.t(`edgeRouting.${route}` as I18nKey));
				d.setValue(ctx.settings.defaultRoute).onChange((v) => ctx.updateSettings({ defaultRoute: v as EdgeRoute }));
			});
		new Setting(el)
			.setName(ctx.t("edgeRouting.radius.name"))
			.addSlider((s) => s.setLimits(0, 30, 1).setValue(ctx.settings.cornerRadius).onChange((v) => ctx.updateSettings({ cornerRadius: v })));
	},
});
