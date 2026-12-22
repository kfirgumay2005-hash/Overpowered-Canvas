import { defineModule } from "../../core/module";
import { bestSide } from "../../geometry/routing";
import type { CanvasNodeLike, Point } from "../../internals/types";
import { onEdgeDropped } from "../shared";
import { logError } from "../../core/log";

/** The central drop zone: the middle half of the node in both directions. */
function inDropZone(node: CanvasNodeLike, p: Point): boolean {
	const qx = node.width / 4;
	const qy = node.height / 4;
	return p.x > node.x + qx && p.x < node.x + node.width - qx && p.y > node.y + qy && p.y < node.y + node.height - qy;
}

const center = (n: CanvasNodeLike): Point => ({ x: n.x + n.width / 2, y: n.y + n.height / 2 });

/**
 * Floating edge ends: drop an edge end on the drop zone in the middle of a card and that end
 * always attaches to the side facing the other end, even after the cards move.
 */
export const floatingEdgesModule = defineModule({
	id: "floating-edges",
	name: "floatingEdges.name",
	description: "floatingEdges.desc",
	group: "edges",
	defaultEnabled: true,
	defaultSettings: {},
	overlapsWith: ["advanced-canvas"],

	enable(ctx) {
		// Before the core computes the path, re-pick the side of floating ends.
		ctx.intercept("edge-update-path", (edge) => {
			const floating = ctx.data.edge(edge).get().floating;
			if (!floating) return undefined;
			if (floating.from) edge.from.side = bestSide(edge.from.node.getBBox(), center(edge.to.node));
			if (floating.to) edge.to.side = bestSide(edge.to.node.getBBox(), center(edge.from.node));
			return undefined;
		});

		// Moving a node changes which side faces the other end.
		ctx.on("node-moved", (node) => {
			for (const edge of node.canvas.getEdgesForNode(node)) {
				const floating = ctx.data.edge(edge).get().floating;
				if (floating?.from || floating?.to) node.canvas.markMoved(edge);
			}
		});

		// An edge drawn from a connection point, or an end dragged to another place.
		ctx.onCanvas((canvas) =>
			onEdgeDropped(canvas, (edge, end, pos) => {
				const floating = { ...ctx.data.edge(edge).get().floating };
				const want = inDropZone(edge[end].node, pos);
				if (!!floating[end] === want) return;
				if (want) floating[end] = true;
				else delete floating[end];
				try {
					// Joins the core's pending undo step (same debounce window).
					ctx.data.edge(edge).set({ floating: Object.keys(floating).length ? floating : undefined });
					canvas.markMoved(edge);
				} catch (error) {
					logError("[overpowered-canvas] floating edge update failed", error);
				}
			}),
		);
	},
});
