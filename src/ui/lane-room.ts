/**
 * How much room the canvas controls (zoom, undo, help…) leave for the bars along the top of a board
 * (ui/top-lane.ts). Decided from where the controls really are, not from the device: a column beside
 * the board takes room at its side, a row along the bottom (phones, see toolbar-size) takes room
 * below and none at the sides.
 */
export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

export interface LaneRoom {
	/** The side controls' width with a gap, on whichever side they are. */
	side: number;
	/** Room a centered palette leaves on both sides, around a center moved by `shift`. */
	inset: number;
	shift: number;
	/** Height a bottom row takes, from its top edge to the bottom of the board. */
	bottom: number;
}

export const LANE_GAP = 6;
/** Room at a side without controls. */
const EDGE = 12;
/** A palette narrower than this is no longer kept in the middle, but between the controls and the other edge. */
const COMFORTABLE = 240;
/** Below this width a palette is no use: it may cover the side controls instead. */
const USABLE = 160;

export function laneRoom(host: Box, controls: readonly Box[]): LaneRoom {
	const width = host.right - host.left;
	const middle = (host.left + host.right) / 2;
	let left = EDGE;
	let right = EDGE;
	let bottom = 0;
	for (const c of controls) {
		const w = c.right - c.left;
		const h = c.bottom - c.top;
		if (w <= 0 || h <= 0) continue;
		if (w > h && c.left < middle && c.right > middle) {
			// A row across the board: beside nothing. At the bottom, the bars end above it.
			if (c.top - host.top > host.bottom - c.bottom) bottom = Math.max(bottom, host.bottom - c.top);
			continue;
		}
		if (c.left + c.right < 2 * middle) left = Math.max(left, c.right - host.left + LANE_GAP);
		else right = Math.max(right, host.right - c.left + LANE_GAP);
	}
	const side = Math.max(left, right);
	const room = { side, inset: side, shift: 0, bottom };
	if (width - 2 * side >= COMFORTABLE || side === EDGE) return room;
	if (width - left - right >= USABLE) return { ...room, inset: (left + right) / 2, shift: (left - right) / 2 };
	return { ...room, inset: EDGE };
}
