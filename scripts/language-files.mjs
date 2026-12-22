/** `import files from "language-files"` in tests: languages/*.json, read anew (vitest would remember an older list of files). */
import { readdirSync, readFileSync } from "node:fs";

const folder = new URL("../languages/", import.meta.url);

export default Object.fromEntries(
	readdirSync(folder)
		.filter((name) => name.endsWith(".json"))
		.map((name) => [name.slice(0, -".json".length), JSON.parse(readFileSync(new URL(name, folder), "utf8"))]),
);
