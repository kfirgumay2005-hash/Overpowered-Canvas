// Where today's daily note is, from the Daily notes settings (pure, unit-tested).

export interface DailyOptions {
	folder?: string;
	format?: string;
	template?: string;
}

export const DEFAULT_FORMAT = "YYYY-MM-DD";

/** The vault path of a day's note; `format` turns a date pattern into text. */
export function dailyPath(opts: DailyOptions, format: (pattern: string) => string): string {
	const folder = (opts.folder ?? "").trim().replace(/^\/+|\/+$/g, "");
	const name = format(opts.format?.trim() || DEFAULT_FORMAT).replace(/\.md$/i, "");
	return `${folder ? `${folder}/` : ""}${name}.md`;
}

/** The template with its date, time and title filled in, as the core's own daily notes do. */
export function fillTemplate(template: string, title: string, format: (pattern: string) => string): string {
	return template
		.replace(/\{\{\s*title\s*\}\}/gi, title)
		.replace(/\{\{\s*date\s*(?::([^}]+))?\}\}/gi, (_m, p?: string) => format(p?.trim() || DEFAULT_FORMAT))
		.replace(/\{\{\s*time\s*(?::([^}]+))?\}\}/gi, (_m, p?: string) => format(p?.trim() || "HH:mm"));
}
