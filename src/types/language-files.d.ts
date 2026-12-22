/** Only in tests, see scripts/language-files.mjs. */
declare module "language-files" {
	const files: Record<string, Partial<Record<string, string>> | undefined>;
	export default files;
}
