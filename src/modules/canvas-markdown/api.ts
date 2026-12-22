/**
 * The button that switches between a canvas and its note. It belongs to canvases; the places that
 * arrange the top bar only choose whether notes have it too.
 */
export type SwitchButtonMode = "all" | "canvas" | "off";

export interface SwitchButtonApi {
	inNotes(): boolean;
	/** Off: only in canvases (or nowhere, when the setting has it hidden). */
	setInNotes(on: boolean): Promise<void>;
}

/** Set while the Canvas ⇄ Markdown module is enabled. */
export const switchButtonHost: { api: SwitchButtonApi | null } = { api: null };
