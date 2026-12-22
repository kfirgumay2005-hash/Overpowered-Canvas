/** All libraries in one file (.opclib), to take to another vault or keep as a backup. Pure, unit-tested. */

export const BUNDLE_EXTENSION = "opclib";
const TYPE = "overpowered-canvas-libraries";

export interface BundledLibrary {
	/** File name with its extension, as in the vault. */
	file: string;
	/** The user's own name for it. */
	title?: string;
	text: string;
}

export interface Bundle {
	libraries: BundledLibrary[];
	/** The user's own names for icons, by the icon's key. */
	names: Record<string, string>;
}

// The type comes first: it tells the file apart without reading all of it.
export const writeBundle = ({ libraries, names }: Bundle): string => JSON.stringify({ type: TYPE, version: 1, names, libraries });

/** Null: not such a file. Throws when it is one, but broken. */
export function readBundle(text: string): Bundle | null {
	if (!text.slice(0, 200).includes(`"${TYPE}"`)) return null;
	const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as { type?: unknown; libraries?: unknown; names?: unknown };
	if (raw.type !== TYPE) return null;
	const libraries = (Array.isArray(raw.libraries) ? raw.libraries : []).flatMap((x: Partial<Record<keyof BundledLibrary, unknown>> | null): BundledLibrary[] => {
		if (typeof x?.file !== "string" || typeof x.text !== "string") return [];
		return [{ file: x.file, text: x.text, ...(typeof x.title === "string" && x.title.trim() ? { title: x.title.trim().slice(0, 80) } : {}) }];
	});
	const names = typeof raw.names === "object" && raw.names ? Object.entries(raw.names).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1]) : [];
	return { libraries, names: Object.fromEntries(names) };
}
