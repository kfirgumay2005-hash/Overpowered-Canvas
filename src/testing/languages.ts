/** The languages users download, as they are in the repository. Only for tests. */
// @ts-expect-error The plugin runs on tablets, so the project has no types for Node; tests run in Node.
import { readdirSync, readFileSync } from "node:fs";
import type { LocaleTable } from "../i18n";

// Read here instead of import.meta.glob: vitest keeps the list of files in its cache and misses new languages.
const folder = new URL("../../languages/", import.meta.url);

export const languages: Record<string, LocaleTable | undefined> = Object.fromEntries(
	(readdirSync(folder) as string[])
		.filter((name) => name.endsWith(".json"))
		.map((name) => [name.slice(0, -".json".length), JSON.parse(readFileSync(new URL(name, folder), "utf8")) as LocaleTable]),
);
