/**
 * The top bar of a tab (Obsidian's view header): its buttons, the back and forward arrows and the
 * title. Any of them can be taken off, separately for canvases and for everything else.
 */
import type { App, WorkspaceLeaf } from "obsidian";
import { SWITCH_KEY, topKeys, type TopBar } from "./logic";

export interface TopPart {
	el: HTMLElement;
	key: string;
	label: string;
	icon: string;
}

/** What each top bar has shown in this session: the list names all of it, whatever is open now. */
const seen: Record<TopBar, Map<string, { label: string; svg: string }>> = { "top-note": new Map(), "top-canvas": new Map() };
export const seenOnTop = (bar: TopBar): ReadonlyMap<string, { label: string; svg: string }> => seen[bar];

export const topBarOf = (leaf: WorkspaceLeaf): TopBar => (leaf.view.getViewType() === "canvas" ? "top-canvas" : "top-note");

const headerOf = (leaf: WorkspaceLeaf) => leaf.view.containerEl.querySelector<HTMLElement>(":scope > .view-header");

function partsOf(leaf: WorkspaceLeaf, header: HTMLElement, hiddenClass: string): TopPart[] {
	const modeButton = (leaf.view as unknown as { modeButtonEl?: HTMLElement }).modeButtonEl;
	const els = Array.from(header.querySelectorAll<HTMLElement>(".view-header-nav-buttons > .clickable-icon, .view-actions > .clickable-icon"));
	const icons = els.map((el) => Array.from(el.querySelector("svg")?.classList ?? []));
	const labels = els.map((el) => el.getAttribute("aria-label") ?? "");
	const keys = topKeys(els.map((el, i) => ({ mode: el === modeButton, classes: Array.from(el.classList).filter((c) => c !== hiddenClass), iconClasses: icons[i]!, label: labels[i]! })));
	const parts = els.map((el, i) => ({ el, key: keys[i]!, label: labels[i]!.split("\n")[0]!.trim() || keys[i]!, icon: el.querySelector("svg")?.outerHTML ?? "" }));
	const title = header.querySelector<HTMLElement>(".view-header-title-container");
	if (title) parts.push({ el: title, key: "title", label: "", icon: "" });
	return parts;
}

/** Takes the parts named in `hidden` (`<bar>:<key>`) off every tab's top bar, and puts the others back. */
export function applyTopBars(app: App, hiddenClass: string, hiddenFor: (leaf: WorkspaceLeaf, bar: TopBar) => ReadonlySet<string>, watch: (header: HTMLElement) => void): void {
	app.workspace.iterateAllLeaves((leaf) => {
		const header = headerOf(leaf);
		if (!header) return;
		watch(header);
		const bar = topBarOf(leaf);
		const hidden = hiddenFor(leaf, bar);
		for (const part of partsOf(leaf, header, hiddenClass)) {
			// A button Obsidian itself keeps out of sight here is not one to offer.
			if (part.el.hasClass(hiddenClass) || getComputedStyle(part.el).display !== "none") seen[bar].set(part.key, { label: part.label, svg: part.icon });
			// The switch button has a setting of its own, which decides whether it is there at all.
			part.el.toggleClass(hiddenClass, part.key !== SWITCH_KEY && hidden.has(`${bar}:${part.key}`));
		}
	});
}
