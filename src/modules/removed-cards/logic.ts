// What a save took off a board, and how it is written to the archive note (pure, unit-tested).
import type { CanvasNodeData } from "../../data/json-canvas";
import { SCHEMA_KEY, type OpcNode } from "../../data/schema";

/** What a card said, as Markdown; null for drawings, groups and empty cards. */
export function contentOf(node: CanvasNodeData): string | null {
	const kind = (node[SCHEMA_KEY] as OpcNode | undefined)?.kind;
	if (kind === "ink" || kind === "line" || kind === "guide") return null;
	if (node.type === "text") return node.text?.trim() ? node.text.trim() : null;
	if (node.type === "file" && node.file) return `[[${node.file.replace(/\.md$/, "")}${node.subpath ?? ""}]]`;
	if (node.type === "link" && node.url) return `<${node.url}>`;
	return null;
}

/** Contents of the cards that were on the board and are gone. One cut and pasted back is not gone. */
export function removedContents(before: readonly CanvasNodeData[], now: readonly CanvasNodeData[]): string[] {
	const ids = new Set(now.map((n) => n.id));
	const still = new Set(now.map(contentOf));
	return before.filter((n) => !ids.has(n.id)).map(contentOf).filter((c): c is string => c !== null && !still.has(c));
}

/** The note's text with a dated section added at its end. */
export function appendRemoved(note: string, heading: string, contents: readonly string[], when: string): string {
	const section = `## ${when}\n\n${contents.join("\n\n---\n\n")}\n`;
	return note.trim() ? `${note.replace(/\s+$/, "")}\n\n${section}` : `# ${heading}\n\n${section}`;
}
