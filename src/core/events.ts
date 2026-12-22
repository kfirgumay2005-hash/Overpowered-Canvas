import type { TFile, Workspace } from "obsidian";
import type { CanvasFileData } from "../data/json-canvas";
import type { CanvasEdgeLike, CanvasItemLike, CanvasLike, CanvasNodeLike } from "../internals/types";
import { logError } from "./log";

export const EVENT_PREFIX = "overpowered-canvas:";

export type InteractionType = "click" | "dblclick" | "contextmenu";

/**
 * Public events, triggered on app.workspace as "overpowered-canvas:<name>".
 * Other plugins listen with app.workspace.on("overpowered-canvas:<name>", ...).
 * The payload tuples are part of the public API — see docs/EVENTS.md.
 */
export interface PublicEventMap {
	// Plugin
	"module-enabled": [moduleId: string];
	"module-disabled": [moduleId: string];

	// Canvas lifecycle and data (events-api module)
	"node-created": [canvas: CanvasLike, node: CanvasNodeLike];
	"node-removed": [canvas: CanvasLike, node: CanvasNodeLike];
	"node-moved": [canvas: CanvasLike, node: CanvasNodeLike];
	"node-changed": [canvas: CanvasLike, node: CanvasNodeLike];
	"edge-created": [canvas: CanvasLike, edge: CanvasEdgeLike];
	"edge-removed": [canvas: CanvasLike, edge: CanvasEdgeLike];
	"edge-changed": [canvas: CanvasLike, edge: CanvasEdgeLike];
	"node-interaction": [canvas: CanvasLike, node: CanvasNodeLike, type: InteractionType, evt: MouseEvent];
	"edge-interaction": [canvas: CanvasLike, edge: CanvasEdgeLike, type: InteractionType, evt: MouseEvent];
	"selection-changed": [canvas: CanvasLike, selection: CanvasItemLike[]];
	undo: [canvas: CanvasLike];
	redo: [canvas: CanvasLike];
	"readonly-changed": [canvas: CanvasLike, readonly: boolean];
	"data-requested": [canvas: CanvasLike, data: CanvasFileData];
	"data-loaded": [canvas: CanvasLike, data: CanvasFileData];
	"before-save": [canvas: CanvasLike];
	"after-save": [canvas: CanvasLike];

	// Features
	"focus-mode-changed": [canvas: CanvasLike, enabled: boolean];
	"group-collapsed": [group: CanvasNodeLike];
	"group-expanded": [group: CanvasNodeLike];
	"presentation-started": [canvas: CanvasLike, slide: CanvasNodeLike];
	"presentation-slide-changed": [canvas: CanvasLike, slide: CanvasNodeLike, index: number];
	"presentation-ended": [canvas: CanvasLike];
	"layer-presentation-started": [canvas: CanvasLike];
	"layer-presentation-step": [canvas: CanvasLike, index: number, layers: readonly string[]];
	"layer-presentation-ended": [canvas: CanvasLike];
	"map-walk-started": [canvas: CanvasLike, node: CanvasNodeLike];
	"map-walk-moved": [canvas: CanvasLike, node: CanvasNodeLike, how?: "tap"];
	"map-walk-ended": [canvas: CanvasLike];
	"selection-encapsulated": [canvas: CanvasLike, file: TFile];
	"page-shown": [canvas: CanvasLike, pageId: string];
	"branch-moved": [canvas: CanvasLike, anchor: CanvasNodeLike, root: CanvasNodeLike, pageId: string | null];
	"page-merged": [canvas: CanvasLike, pageId: string];
	"portal-opened": [canvas: CanvasLike, portal: CanvasNodeLike];
	"portal-closed": [canvas: CanvasLike, portal: CanvasNodeLike];
	"pdf-inserted": [canvas: CanvasLike, file: TFile, pages: number];
	"style-attribute-changed": [canvas: CanvasLike, item: CanvasItemLike, key: string, value: string | null];
	"layout-applied": [canvas: CanvasLike, nodes: CanvasNodeLike[], algorithm: string];
	"branch-collapsed": [node: CanvasNodeLike];
	"branch-expanded": [node: CanvasNodeLike];
	"stroke-added": [canvas: CanvasLike, carrier: CanvasNodeLike, strokeId: string];
	"strokes-erased": [canvas: CanvasLike, count: number];
	"drawing-mode-changed": [canvas: CanvasLike, tool: string | null];
	"shape-created": [canvas: CanvasLike, node: CanvasNodeLike];
	"sticky-created": [canvas: CanvasLike, node: CanvasNodeLike];
	"item-lock-changed": [canvas: CanvasLike, item: CanvasItemLike, locked: boolean];
	"minimap-toggled": [canvas: CanvasLike, visible: boolean];
	"frame-focused": [canvas: CanvasLike, frame: CanvasNodeLike];
	"board-template-applied": [canvas: CanvasLike, templateName: string];
	"kanban-moved": [canvas: CanvasLike, node: CanvasNodeLike, file: TFile, value: string];
	"query-group-refreshed": [canvas: CanvasLike, group: CanvasNodeLike, added: number, removed: number];
	"outline-copied": [canvas: CanvasLike, cards: number];
	"outline-inserted": [canvas: CanvasLike, nodes: CanvasNodeLike[]];
	"note-exported": [canvasFile: TFile, note: TFile];
	"canvas-updated-from-note": [canvasFile: TFile, note: TFile, added: number, removed: number, updated: number];
	"note-block-dropped": [canvas: CanvasLike, node: CanvasNodeLike];
	"card-relinked": [canvas: CanvasLike, node: CanvasNodeLike];
	"text-highlighted": [canvas: CanvasLike, node: CanvasNodeLike];
	"text-colored": [canvas: CanvasLike, node: CanvasNodeLike];
	"column-card-added": [canvas: CanvasLike, node: CanvasNodeLike, kind: "child" | "sibling"];
	"column-card-resized": [canvas: CanvasLike, node: CanvasNodeLike];
	"toc-shown": [canvas: CanvasLike, parentId: string];
	"toc-arranged": [canvas: CanvasLike, parentId: string];
	"toc-closed": [canvas: CanvasLike];
	"handwriting-to-text": [canvas: CanvasLike, node: CanvasNodeLike];
	"drawing-embedded": [canvas: CanvasLike, path: string];
	"toc-locked": [canvas: CanvasLike, locked: boolean];
	"toc-tool": [canvas: CanvasLike, tool: "ink" | "highlight" | "color"];
	"ink-embedded": [canvas: CanvasLike, card: CanvasNodeLike, strokes: number];
	"ink-taken-out": [canvas: CanvasLike, strokes: number];
	"paper-changed": [canvas: CanvasLike];
	"paper-exported": [canvas: CanvasLike, path: string];
	"lasso-selected": [canvas: CanvasLike, items: CanvasItemLike[]];
	"selection-cut": [canvas: CanvasLike, count: number];
	"smart-group-changed": [canvas: CanvasLike, change: "group" | "ungroup", cards: number];
	"card-split": [canvas: CanvasLike, cards: number];
	"cards-merged": [canvas: CanvasLike, node: CanvasNodeLike, cards: number];
	"cards-to-notes": [canvas: CanvasLike, files: TFile[]];
	"look-applied": [canvas: CanvasLike, items: number];
	"board-filtered": [canvas: CanvasLike, filter: { colors: readonly string[]; tags: readonly string[]; around?: readonly string[] }];
	"board-from-links": [file: TFile, cards: number];
	"linked-notes-added": [canvas: CanvasLike, card: CanvasNodeLike, added: number];
	"mermaid-copied": [canvas: CanvasLike, cards: number];
	"mermaid-inserted": [canvas: CanvasLike, nodes: CanvasNodeLike[]];
	"comments-changed": [canvas: CanvasLike, node: CanvasNodeLike, open: number];
	"link-preview-changed": [canvas: CanvasLike, node: CanvasNodeLike, preview: boolean];
	"view-saved": [canvas: CanvasLike, name: string];
	"view-opened": [canvas: CanvasLike, name: string];
	"note-picked": [canvas: CanvasLike, node: CanvasNodeLike, kind: "daily" | "random"];
	"card-pinned": [canvas: CanvasLike, node: CanvasNodeLike];
	"card-unpinned": [nodeId: string];
	"background-changed": [canvas: CanvasLike];
	"effect-changed": [canvas: CanvasLike, items: number];
	"sticker-added": [canvas: CanvasLike, node: CanvasNodeLike];
	"icon-library-imported": [path: string, icons: number];
	"icon-added": [canvas: CanvasLike, node: CanvasNodeLike];
	"wire-added": [canvas: CanvasLike, edge: CanvasEdgeLike];
	"symbol-turned": [canvas: CanvasLike, node: CanvasNodeLike];
	"note-view-copied": [canvas: CanvasLike, link: string];
	"note-view-changed": [canvasFile: TFile, notePath: string];
	"board-exported": [canvas: CanvasLike, format: string, path: string];
	"image-copied": [canvas: CanvasLike, node: CanvasNodeLike];
	"flashcard-reviewed": [path: string, nodeId: string, rating: number];
}

export type PublicEventName = keyof PublicEventMap;

export class PublicEvents {
	constructor(private readonly workspace: Workspace) {}

	emit<K extends PublicEventName>(name: K, ...args: PublicEventMap[K]): void {
		try {
			this.workspace.trigger(`${EVENT_PREFIX}${name}`, ...args);
		} catch (error) {
			// A listener in another plugin must never break us.
			logError(`[overpowered-canvas] listener of ${name} threw`, error);
		}
	}
}
