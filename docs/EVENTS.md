# Public events

Overpowered Canvas triggers events on `app.workspace`, all prefixed with `overpowered-canvas:`.
Listen from another plugin (or a script) like this:

```ts
this.registerEvent(
	this.app.workspace.on("overpowered-canvas:node-created", (canvas, node) => {
		console.log("new card", node.id, "in", canvas.view.file?.path);
	}),
);
```

`canvas`, `node` and `edge` are Obsidian's own (undocumented) canvas objects. Treat them as
read-only unless you know the internals. Payloads are listed below; types are in
`src/core/events.ts` (`PublicEventMap`).

## Canvas lifecycle (module "Events API")

| Event | Payload | When |
|---|---|---|
| `node-created` | canvas, node | A card or group was added (created, pasted, loaded). |
| `node-removed` | canvas, node | A card or group was removed. |
| `node-moved` | canvas, node | Position or size changed. |
| `node-changed` | canvas, node | Its data changed (setData, undo/redo, our extra data). |
| `edge-created` / `edge-removed` / `edge-changed` | canvas, edge | Same for edges. |
| `node-interaction` | canvas, node, type, evt | `type` is `click`, `dblclick` or `contextmenu`. |
| `edge-interaction` | canvas, edge, type, evt | Same for edges. |
| `selection-changed` | canvas, items | The selection changed. |
| `undo` / `redo` | canvas | After undo / redo applied a step. |
| `readonly-changed` | canvas, readonly | Read-only mode toggled. |
| `data-requested` | canvas, data | `canvas.getData()` produced data (saving, history, copy). |
| `data-loaded` | canvas, data | A file was loaded into the canvas. |
| `before-save` / `after-save` | canvas | Around writing the file. |

## Features (emitted by their modules)

| Event | Payload |
|---|---|
| `module-enabled` / `module-disabled` | moduleId |
| `focus-mode-changed` | canvas, enabled |
| `group-collapsed` / `group-expanded` | group |
| `presentation-started` | canvas, slide |
| `presentation-slide-changed` | canvas, slide, index |
| `presentation-ended` | canvas |
| `layer-presentation-started` | canvas (a presentation by layers began) |
| `layer-presentation-step` | canvas, index (0 = the first step), layers (ids the step reveals); also after going back |
| `layer-presentation-ended` | canvas (the saved layer visibility is back) |
| `map-walk-started` | canvas, node (walking through a map with the arrow keys began here) |
| `map-walk-moved` | canvas, node (the card the walk is on now, also the first one), how (`"tap"` for a tap on the empty board or on an arrow beside the card, else absent) |
| `map-walk-ended` | canvas |
| `selection-encapsulated` | canvas, newFile |
| `page-shown` | canvas, pageId (`""` = the main page) — a view switched page |
| `branch-moved` | canvas, anchor, root, pageId (`null` when the branch moved to another spot of the same page) |
| `page-merged` | canvas, pageId |
| `portal-opened` / `portal-closed` | canvas, portal |
| `pdf-inserted` | canvas, file, pages |
| `style-attribute-changed` | canvas, item, key, value |
| `layout-applied` | canvas, nodes, algorithm |
| `branch-collapsed` / `branch-expanded` | node |
| `stroke-added` | canvas, carrier, strokeId |
| `strokes-erased` | canvas, count |
| `drawing-mode-changed` | canvas, tool (null = off) |
| `shape-created` / `sticky-created` | canvas, node |
| `item-lock-changed` | canvas, item, locked |
| `minimap-toggled` | canvas, visible |
| `frame-focused` | canvas, frame |
| `board-template-applied` | canvas, templateName |
| `kanban-moved` | canvas, node, file, value |
| `query-group-refreshed` | canvas, group, added, removed |
| `outline-copied` | canvas, cards |
| `outline-inserted` | canvas, nodes |
| `note-exported` | canvasFile, note |
| `note-block-dropped` | canvas, node (a block dragged or sent from a note) |
| `card-relinked` | canvas, node (a card moved onto a child / sibling target of another card) |
| `text-highlighted` | canvas, node (words highlighted or unhighlighted with the text highlighter) |
| `text-colored` | canvas, node (words colored, or their color taken off, with the text color tool) |
| `column-card-added` | canvas, node, kind (`"child"` or `"sibling"`: a card added from the column view) |
| `column-card-resized` | canvas, node (a card resized from the column view, at its real size) |
| `toc-shown` | canvas, parentId (the table of contents shows this card's children; `""` = a page's top cards) |
| `toc-arranged` | canvas, parentId (cells of that level were moved, grouped, recolored or ungrouped) |
| `toc-closed` | canvas |
| `toc-tool` | canvas, tool (`"ink"`, `"highlight"` or `"color"` turned on in the table of contents) |
| `toc-locked` | canvas, locked (the table of contents' layout was locked or unlocked) |
| `handwriting-to-text` | canvas, node (a text card made from handwriting: the writing box, or reading drawings) |
| `drawing-embedded` | canvas, path (a drawing put into an SVG file for notes; the file follows the drawing) |
| `ink-embedded` | canvas, card, strokes (strokes moved into a card: a new card made around them, or the card under them) |
| `ink-taken-out` | canvas, strokes (strokes stuck to a card freed onto the board) |
| `paper-changed` | canvas (the page format was set, changed or turned off, or a sheet added or removed) |
| `paper-exported` | canvas, path (the sheets saved as a PDF, or as pictures in that folder) |
| `lasso-selected` | canvas, items (what the lasso selected) |
| `selection-cut` | canvas, count |
| `smart-group-changed` | canvas, change (`"group"` or `"ungroup"`), cards (how many cards were grouped or ungrouped) |
| `canvas-updated-from-note` | canvasFile, note, added, removed, updated |
| `card-split` | canvas, cards (how many the card became) |
| `cards-merged` | canvas, node (the merged card), cards |
| `cards-to-notes` | canvas, files |
| `look-applied` | canvas, items (how many took the copied look) |
| `board-filtered` | canvas, filter (`colors`, `tags`, `around`: card ids) |
| `board-from-links` | file (the new canvas), cards |
| `linked-notes-added` | canvas, card, added |
| `mermaid-copied` / `mermaid-inserted` | canvas, cards (a count) / nodes |
| `comments-changed` | canvas, node, open (comments not resolved) |
| `link-preview-changed` | canvas, node, preview (`false`: back to the live page) |
| `view-saved` / `view-opened` | canvas, name |
| `note-picked` | canvas, node, kind (`"daily"` or `"random"`) |
| `card-pinned` / `card-unpinned` | canvas, node / nodeId (the board may be closed by then) |
| `background-changed` | canvas |
| `effect-changed` | canvas, items |
| `sticker-added` | canvas, node |
| `icon-library-imported` | path (of the library in the vault), icons (how many) |
| `icon-added` | canvas, node (an icon of a library put on the board) |
| `wire-added` | canvas, edge (drawn from a pin of a circuit symbol) |
| `symbol-turned` | canvas, node (a circuit symbol was turned or mirrored) |
| `note-view-copied` | canvas, link (the embed put on the clipboard) |
| `note-view-changed` | canvasFile, notePath (a view in a note was resized or moved) |
| `board-exported` | canvas, format, path |
| `image-copied` | canvas, node |
| `flashcard-reviewed` | path (of the canvas), nodeId, rating (1–4) |
