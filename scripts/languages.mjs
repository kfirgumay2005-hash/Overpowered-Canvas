/**
 * The languages in languages/*.json.
 *   node scripts/languages.mjs                  what is missing or doesn't fit in each file
 *   node scripts/languages.mjs export <dir>     the English texts in parts, one per line ("\n" for a line break)
 *   node scripts/languages.mjs import <dir>     <dir>/<part>.<id>.txt, line for line, into languages/<id>.json
 * Obsidian has no translation for some of our languages. Their files also hold Obsidian's own canvas texts, under
 * "obsidian:<key>", imported from <dir>/core.<id>.txt: the lines of src/i18n/locales/obsidian-hi.ts, in that order.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { readLocale } from "./locale-packs.mjs";

const PART = 15_000;
const folder = new URL("../languages/", import.meta.url);
const { table: en } = await readLocale("en");
const keys = Object.keys(en);
const OBSIDIAN = "obsidian:";
const core = [...readFileSync(new URL("../src/i18n/locales/obsidian-hi.ts", import.meta.url), "utf8").matchAll(/^\s*"([\w.-]+)":/gm)].map((m) => OBSIDIAN + m[1]);
const parts = [[]];
let size = 0;
for (const key of keys) {
	if (size > PART) {
		parts.push([]);
		size = 0;
	}
	parts.at(-1).push(key);
	size += en[key].length;
}
const line = (text) => text.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");
const unline = (text) => text.replace(/\\(n|\\)/g, (_, c) => (c === "n" ? "\n" : "\\"));
/** What a translation must keep: placeholders, bold, code, links and keys. */
const marks = (text) => JSON.stringify([[...text.matchAll(/\{\w+\}/g)].map(String).sort(), text.split("**").length, text.split("`").length, [...text.matchAll(/\[\[|\]\(|https?:\/\/[^\s)]+/g)].length, text.split("\n").length]);
const read = (id) => (existsSync(new URL(`${id}.json`, folder)) ? JSON.parse(readFileSync(new URL(`${id}.json`, folder), "utf8")) : {});

const [command, dir] = process.argv.slice(2);
if (command === "export") {
	mkdirSync(dir, { recursive: true });
	parts.forEach((part, i) => writeFileSync(`${dir}/${String(i + 1).padStart(2, "0")}.en.txt`, part.map((key) => line(en[key])).join("\n") + "\n"));
	console.log(`${parts.length} parts, ${keys.length} texts`);
} else if (command === "import") {
	const files = readdirSync(dir).map((name) => /^(\d+|core)\.([\w-]+)\.txt$/.exec(name)).filter((m) => m && m[2] !== "en");
	for (const id of new Set(files.map((m) => m[2]))) {
		const table = read(id);
		for (const [name, part] of files.filter((m) => m[2] === id)) {
			const lines = readFileSync(`${dir}/${name}`, "utf8").replace(/\n$/, "").split("\n");
			const own = part === "core" ? core : parts[Number(part) - 1];
			if (lines.length !== own.length) {
				console.log(`${name}: ${lines.length} lines instead of ${own.length}; left out`);
				continue;
			}
			own.forEach((key, i) => (table[key] = unline(lines[i])));
		}
		writeFileSync(new URL(`${id}.json`, folder), JSON.stringify(Object.fromEntries([...keys, ...core].filter((k) => table[k]).map((k) => [k, table[k]])), null, "\t") + "\n");
	}
}
if (command !== "export")
	for (const name of readdirSync(folder).filter((n) => n.endsWith(".json"))) {
		const table = read(name.slice(0, -5));
		const missing = keys.filter((key) => !table[key]);
		const own = core.filter((key) => table[key]).length;
		const wrong = keys.filter((key) => table[key] && marks(table[key]) !== marks(en[key]));
		console.log(`${name}: ${keys.length - missing.length}/${keys.length}${own ? `, Obsidian's own texts ${own}/${core.length}` : ""}${wrong.length ? `, other marks than English: ${wrong.join(" ")}` : ""}`);
	}
