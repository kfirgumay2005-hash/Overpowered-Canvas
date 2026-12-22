import type { TFile } from "obsidian";
import type { SymbolInfo } from "../../data/schema";

/** What other modules and the tutorials ask of the icon libraries (set while the module is enabled, else null). */
export interface IconLibrariesApi {
	/** Adds a library that is taken away again, with the icons placed from it, by the returned function. */
	practice(name: string, text: string): Promise<() => Promise<void>>;
	/**
	 * A symbol drawn turned or mirrored: its picture, pins and origin, and the origin of the drawing it
	 * has now. Null when its library is gone.
	 */
	orient(from: SymbolInfo, to: Pick<SymbolInfo, "turn" | "mirror">): Promise<{ file: TFile; info: SymbolInfo; origin: [number, number]; was: [number, number] } | null>;
	/** The picture of a dot where wires meet, for apps that show the board without the plugin. */
	joint(): Promise<TFile>;
}

export const iconLibrariesHost: { api: IconLibrariesApi | null } = { api: null };
