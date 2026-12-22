/** Where KiCad's own libraries come from: a KiCad installed on this computer, or its public repository. */
import { Platform, requestUrl } from "obsidian";
import { SYMBOLS_EXTENSION } from "./kicad";

/** Enough for a first circuit, in the order they are listed. */
export const BASIC_LIBRARIES = ["Device", "power", "Switch", "LED", "Diode", "Transistor_BJT"] as const;
/** The last release that keeps each library in one file. */
const REPOSITORY = "https://gitlab.com/kicad/libraries/kicad-symbols/-/raw/9.0.6";

export async function downloadLibrary(name: string): Promise<string> {
	return (await requestUrl({ url: `${REPOSITORY}/${name}.${SYMBOLS_EXTENSION}` })).text;
}

export interface PcLibrary {
	name: string;
	path: string;
	size: number;
	/** Kept in the user's own KiCad folder. */
	mine: boolean;
}

interface Fs {
	promises: {
		readdir(path: string): Promise<string[]>;
		stat(path: string): Promise<{ size: number }>;
		readFile(path: string, encoding: "utf8"): Promise<string>;
	};
}
/** Only on computers: these files are outside the vault, so there is no other way to them. */
const fs = (): Fs["promises"] | null => {
	if (!Platform.isDesktopApp) return null;
	const nodeRequire = (window as unknown as { require?: (m: string) => unknown }).require;
	return nodeRequire ? (nodeRequire("fs") as Fs).promises : null;
};
const env = (name: string): string => (window as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name] ?? "";

/** "10.0" before "9.0", and names that aren't versions last. */
export const newestFirst = (names: readonly string[]): string[] => [...names].sort((a, b) => (Number.parseFloat(b) || 0) - (Number.parseFloat(a) || 0));

/** The libraries of the newest KiCad on this computer, and the user's own ones. */
export async function pcLibraries(): Promise<PcLibrary[]> {
	const files = fs();
	if (!files) return [];
	const list = (path: string) => files.readdir(path).catch((): string[] => []);
	const found = new Map<string, PcLibrary>();
	const read = async (folder: string, mine: boolean): Promise<boolean> => {
		const names = (await list(folder)).filter((n) => n.endsWith(`.${SYMBOLS_EXTENSION}`));
		await Promise.all(
			names.map(async (n) => {
				const path = `${folder}/${n}`;
				const info = await files.stat(path).catch(() => null);
				if (info) found.set(path, { name: n.slice(0, -SYMBOLS_EXTENSION.length - 1), path, size: info.size, mine });
			}),
		);
		return names.length > 0;
	};
	const installed = async (): Promise<string[]> => {
		if (Platform.isMacOS) return ["/Applications/KiCad/KiCad.app/Contents/SharedSupport/symbols", "/Applications/KiCad.app/Contents/SharedSupport/symbols"];
		if (Platform.isWin) {
			const roots = [`${env("ProgramFiles")}/KiCad`, `${env("LOCALAPPDATA")}/Programs/KiCad`, "C:/Program Files/KiCad"];
			return (await Promise.all(roots.map(async (root) => newestFirst(await list(root)).map((v) => `${root}/${v}/share/kicad/symbols`)))).flat();
		}
		return ["/usr/share/kicad/symbols", "/usr/local/share/kicad/symbols", "/var/lib/flatpak/app/org.kicad.KiCad/current/active/files/share/kicad/symbols", "/var/lib/flatpak/runtime/org.kicad.KiCad.Library.Symbols/x86_64/stable/active/files"];
	};
	for (const folder of await installed()) if (await read(folder, false)) break;
	const home = env("USERPROFILE") || env("HOME");
	if (home) for (const root of [`${home}/Documents/KiCad`, `${home}/.local/share/kicad`]) for (const v of newestFirst(await list(root))) await read(`${root}/${v}/symbols`, true);
	return [...found.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

export async function readPcLibrary(library: PcLibrary): Promise<string> {
	const files = fs();
	if (!files) throw new Error("Only on computers");
	return files.readFile(library.path, "utf8");
}
