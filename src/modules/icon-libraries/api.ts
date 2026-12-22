/** What a tutorial asks of the icon libraries (set while the module is enabled, else null). */
export interface IconLibrariesApi {
	/** Adds a library that is taken away again, with the icons placed from it, by the returned function. */
	practice(name: string, text: string): Promise<() => Promise<void>>;
}

export const iconLibrariesHost: { api: IconLibrariesApi | null } = { api: null };
