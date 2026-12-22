/**
 * `import packs from "locale-packs"` → the UI languages that ship inside main.js: the values of
 * each table in the key order of en.ts, as JSON, deflate-raw compressed and base64 encoded. As plain
 * text they were 1.8 MB of main.js; packed they are 0.6 MB, and only the one in use is unpacked.
 */
import esbuild from "esbuild";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

export const PACKED = ["zh", "ja", "hi", "ru"];
const file = (id) => fileURLToPath(new URL(`../src/i18n/locales/${id}.ts`, import.meta.url));

/** The table of one language file, and the files it is made of. */
export async function readLocale(id) {
	const out = await esbuild.build({ entryPoints: [file(id)], bundle: true, write: false, format: "esm", charset: "utf8", metafile: true, logLevel: "silent" });
	const module = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].contents).toString("base64")}`);
	return { table: module[id], files: Object.keys(out.metafile.inputs) };
}

export const packValues = (values) => deflateRawSync(Buffer.from(JSON.stringify(values)), { level: 9 }).toString("base64");

export const localePacksPlugin = {
	name: "locale-packs",
	setup(build) {
		build.onResolve({ filter: /^locale-packs$/ }, (args) => ({ path: args.path, namespace: "locale-packs" }));
		build.onLoad({ filter: /.*/, namespace: "locale-packs" }, async () => {
			const en = await readLocale("en");
			const locales = await Promise.all(PACKED.map(readLocale));
			const packs = Object.fromEntries(locales.map(({ table }, i) => [PACKED[i], packValues(Object.keys(en.table).map((key) => table[key]))]));
			const watchFiles = [en, ...locales].flatMap((l) => l.files).map((f) => fileURLToPath(new URL(`../${f}`, import.meta.url)));
			return { contents: `export default ${JSON.stringify(packs)};`, loader: "js", watchFiles };
		});
	},
};
