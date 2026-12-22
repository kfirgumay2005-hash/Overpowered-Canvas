/** Wires that meet: one wire becomes two at a dot, and two become one when the dot is no longer needed. Pure, unit-tested. */
import type { CanvasEdgeData, EdgeSide } from "../../data/json-canvas";
import { SCHEMA_KEY, type OpcEdge } from "../../data/schema";
import type { Point } from "../../internals/types";
import type { Tap } from "./pins";

type Extra = Partial<OpcEdge>;
const extraOf = (edge: CanvasEdgeData): Extra => (edge[SCHEMA_KEY] ?? {}) as Extra;

/** An edge with other extra data; what is undefined or empty is left out. */
function withExtra(edge: CanvasEdgeData, change: Extra): CanvasEdgeData {
	const extra = Object.fromEntries(Object.entries({ ...extraOf(edge), ...change }).filter(([, v]) => v !== undefined && !(typeof v === "object" && v !== null && !Object.keys(v).length)));
	return { ...edge, [SCHEMA_KEY]: extra };
}

/** Only what is there. */
const both = <T>(from: T | undefined, to: T | undefined): { from?: T; to?: T } => ({ ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) });

/** The two halves of a wire cut at `tap`, where the card `joint` is. The first one stays the same edge. */
export function splitWire(edge: CanvasEdgeData, tap: Tap, joint: string, id: string): [CanvasEdgeData, CanvasEdgeData] {
	const { pins, floating, waypoints } = extraOf(edge);
	const first = withExtra({ ...edge, toNode: joint, toSide: tap.from, toEnd: "none" }, { pins: both(pins?.from, tap.from), floating: both(floating?.from, undefined), waypoints: waypoints?.slice(0, tap.segment), labelT: undefined });
	const second = withExtra({ ...edge, id, fromNode: joint, fromSide: tap.to, fromEnd: "none" }, { pins: both(tap.to, pins?.to), floating: both(undefined, floating?.to), waypoints: waypoints?.slice(tap.segment), labelT: undefined });
	delete second.label;
	return [first, second];
}

/** A wire the other way round. */
function reversed(edge: CanvasEdgeData): CanvasEdgeData {
	const { pins, floating, waypoints } = extraOf(edge);
	return withExtra(
		{ ...edge, fromNode: edge.toNode, fromSide: edge.toSide, fromEnd: edge.toEnd ?? "arrow", toNode: edge.fromNode, toSide: edge.fromSide, toEnd: edge.fromEnd ?? "none" },
		{ pins: both(pins?.to, pins?.from), floating: both(floating?.to, floating?.from), waypoints: waypoints && [...waypoints].reverse() },
	);
}

/** One wire in place of the two that meet at the card `joint`. Null: it would lead back to where it starts. */
export function mergeWires(one: CanvasEdgeData, other: CanvasEdgeData, joint: string, at: Point): CanvasEdgeData | null {
	// Keeps the direction of a wire that is only passing through.
	const [head, tail] = one.toNode === joint ? [one, other] : other.toNode === joint ? [other, one] : [reversed(one), other];
	const a = head;
	const b = tail.fromNode === joint ? tail : reversed(tail);
	const [x, y] = [extraOf(a), extraOf(b)];
	if (a.fromNode === joint || b.toNode === joint || (a.fromNode === b.toNode && x.pins?.from === y.pins?.to)) return null;
	const bends = x.waypoints?.length || y.waypoints?.length ? [...(x.waypoints ?? []), [at.x, at.y] as [number, number], ...(y.waypoints ?? [])] : undefined;
	const label = a.label || b.label;
	return withExtra(
		{ ...a, toNode: b.toNode, toSide: b.toSide, toEnd: b.toEnd ?? "arrow", ...(label ? { label } : {}) },
		{ pins: both(x.pins?.from, y.pins?.to), floating: both(x.floating?.from, y.floating?.to), waypoints: bends },
	);
}

/** The pins of a dot that have a wire. */
export const takenSides = (edges: Iterable<{ from: { node: { id: string }; side: EdgeSide }; to: { node: { id: string }; side: EdgeSide } }>, joint: string): Set<string> => {
	const taken = new Set<string>();
	for (const e of edges) for (const end of [e.from, e.to]) if (end.node.id === joint) taken.add(end.side);
	return taken;
};
