import type { CanvasLike } from "../../internals/types";

/** What the library panel asks of the circuits (set while the module is enabled, else null). */
export interface CircuitsApi {
	/** Puts the list of parts on the board, or brings the one that is there up to date. */
	listParts(canvas: CanvasLike): void;
}

export const circuitsHost: { api: CircuitsApi | null } = { api: null };
