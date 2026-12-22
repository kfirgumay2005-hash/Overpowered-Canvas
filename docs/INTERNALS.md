# Obsidian Canvas internals we rely on

Obsidian's public API does not expose the Canvas view. Everything below is undocumented and
may change in any Obsidian release. Rules:

- Every internal member the plugin touches is listed here **before** it is used.
- Code reaches internals only through `src/internals/` (types, guards, probe) and each
  module's `patches.ts`.
- **Status:** 🟡 *source* = read from Obsidian's bundled `app.js` (used only to form hypotheses);
  🟢 *runtime* = confirmed at runtime with the probe (Diagnostics → “Copy canvas internals report”).
  A member is not relied on in a released phase until it is 🟢.
- The core refuses to touch a canvas view whose shape doesn't match
  (`findCanvasShapeProblems` in `src/internals/guards.ts`) and logs the mismatch instead.

Verified against: **Obsidian 1.14.4 (desktop, Windows)**.

## Views

| Member | What it does | Status |
|---|---|---|
| view type `"canvas"` | `workspace.getLeavesOfType("canvas")` returns canvas leaves; deferred leaves have no `view.canvas` yet and are skipped. | 🟡 source |
| `view.canvas` | The Canvas instance owned by the view. Survives switching files in the same leaf (`setViewData(data, clear=true)` clears and reloads it). | 🟡 source |
| `view.file` | The `.canvas` TFile. | 🟡 source |
| `view.getViewData()` | Serializes `canvas.data` with a tab-indented printer that keeps all-primitive objects and arrays on one line. | 🟡 source |
| `view.setViewData(text, clear)` | `JSON.parse` → `canvas.setData(...)`. Empty text → placeholder. A parse error throws (vanilla behavior). | 🟡 source |
| `view.requestSave()` | Debounced write of `getViewData()` to disk (standard `TextFileView`). | 🟡 source |

## Canvas

| Member | What it does | Status |
|---|---|---|
| `nodes: Map<id, node>`, `edges: Map<id, edge>` | Live items. | 🟡 source |
| `selection: Set<node \| edge>` | Current selection. | 🟡 source |
| `data` | Last full file data. **`getData()` returns `{...data, nodes, edges}`, so root-level unknown keys survive saves.** | 🟡 source |
| `getData()` | Rebuilds nodes (sorted by z-index) and edges from the live items. | 🟡 source |
| `setData(d)` | `importData(d, true)`, `data = d`, `pushHistory(d)`. `{}` shows the placeholder. | 🟡 source |
| `importData(d, clear)` | Creates/updates items. **Nodes with a type other than text/file/link/group are skipped**, and so are edges whose endpoints are missing — they are dropped on the next save. | 🟡 source |
| `requestSave(pushHistory = true)` | `data = getData()`, `requestPushHistory(data)`, `view.requestSave()`. | 🟡 source |
| `requestPushHistory` | `debounce(pushHistory, 250, true)` — Obsidian `Debouncer` with `run()` / `cancel()`. | 🟡 source |
| `pushHistory(d)` / `history` | `history = { data: snapshot[], current, max: 100 }` with `canUndo/canRedo/undo/redo/push/replace/clear`. Snapshots are full `getData()` results. | 🟡 source |
| `undo()` / `redo()` / `applyHistory(d)` | `importData(d, true)`, `data = d`, `view.requestSave()`. | 🟡 source |
| `markDirty(item)` / `markMoved(item)` / `requestFrame()` | Schedule re-render / re-index / a render frame. | 🟡 source |
| `x`, `y`, `zoom` | Viewport. `zoom` is log2 of the scale. | 🟡 source |
| `setViewport(x, y, zoom)` | Jumps the viewport (used by the benchmark). | 🟡 source |
| `zoomToFit()`, `zoomToSelection()`, `zoomToBbox(bbox)`, `getViewportBBox()` | Viewport helpers. | 🟡 source |
| `readonly` | Core read-only mode flag (`setReadonly(bool)`). | 🟡 source |
| `wrapperEl`, `canvasEl`, `cardMenuEl` | DOM roots: whole view / transformed layer / bottom card menu. | 🟡 source |
| `config.defaultTextNodeDimensions`, `config.defaultFileNodeDimensions` | `{250×60}` and `{400×400}` — "better defaults" in Phase 1. | 🟡 source |

### History — consequences for this plugin

1. Every change to `x-opc` (on items or the root) is part of the native undo stack automatically,
   because snapshots come from `getData()`.
2. **Snapshots are shallow.** `node.getData()` spreads `unknownData`, so the object stored under
   `"x-opc"` is *shared* between the live node and every snapshot. Mutating it in place would
   silently rewrite history. **All `x-opc` writes create new objects** (`src/data/access.ts`).
3. One user action = one undo step: `ctx.history.transaction(canvas, fn)` flushes any pending
   snapshot, runs `fn`, cancels what Obsidian queued meanwhile, then pushes exactly one snapshot
   (`src/core/history.ts`). If `fn` throws, the canvas is restored from the pre-transaction snapshot.
4. Undo/redo re-applies data through `importData`, which calls `node.setData` — this is where
   modules will hook re-rendering of their visuals (Phase 1).

## Nodes

| Member | What it does | Status |
|---|---|---|
| `x, y, width, height, color` | Geometry and color. `setData` rounds coordinates. | 🟡 source |
| `unknownData` | Everything in the node JSON except `x/y/width/height/color` (it also holds `id`, `type`, `text`…). `getData()` spreads it first, then writes the known fields. **Our `"x-opc"` key lives here.** | 🟡 source |
| `getData()` / `setData(d)` | Serialize / apply. Subclasses add `text` (text), `file`+`subpath` (file), `url` (link), `label`+`background`+`backgroundStyle` (group). | 🟡 source |
| `nodeEl` | Root DOM element (`.canvas-node`). | 🟡 source |
| `render()`, `getBBox()`, `moveTo`, `resize`, `moveAndResize`, `setColor`, `updateBreakpoint`, `showMenu` | Rendering, geometry and menus — used from Phase 1 on. | 🟡 source |

## Edges

| Member | What it does | Status |
|---|---|---|
| `from`, `to` | `{ node, side, end }`; `end` is `"none"` or `"arrow"`. Defaults: `fromEnd: none`, `toEnd: arrow`. | 🟡 source |
| `unknownData`, `getData()`, `setData(d)` | Same pattern as nodes. | 🟡 source |
| `lineGroupEl`, `lineEndGroupEl`, `path`, `labelElement` | SVG/DOM parts — Phase 1. | 🟡 source |

## Workspace / app

| Member | What it does | Status |
|---|---|---|
| `canvas:node-menu`, `canvas:edge-menu`, `canvas:selection-menu`, `canvas:node-connection-drop-menu` | Workspace events fired when Obsidian builds canvas context menus. | 🟡 source |
| `app.plugins.enabledPlugins: Set<string>` | Enabled community plugin ids (coexistence check). Falls back to "none enabled" if missing. | 🟡 source |

## How to verify (runtime)

1. Disable **Advanced Canvas** (it patches the same objects) and reload Obsidian (Ctrl+R).
2. Open a canvas that contains a text card, a group and at least one edge; click into it.
3. Enable the **Diagnostics** module and run the command “Copy canvas internals report”. The
   report is copied to the clipboard.
4. Paste the report back to Claude; every 🟡 row confirmed by it becomes 🟢 with the date.

## Phase 1–2 additions (verified at runtime in Obsidian 1.14.4 unless noted)

| Member | What it does | Status |
|---|---|---|
| `canvas.menu.render(rebuild)` / `menu.menuEl` | Selection toolbar; `rebuild=false` only repositions. We append buttons after a rebuild and re-run positioning. | 🟢 runtime |
| `canvas.cardMenuEl`, `canvas.dragTempNode(evt, size, cb)` | Bottom card bar and its drag-to-place helper (cb gets the top-left). | 🟢 runtime |
| `canvas.config.{defaultTextNodeDimensions, defaultFileNodeDimensions, minContainerDimension}` | Per-canvas defaults read by `createTextNode`/`createFileNode` and resizing. | 🟢 runtime |
| `canvas.getEdgesForNode`, `edgeFrom`/`edgeTo` (`add`/`delete`/`getArray`) | Node → edges index. **`edge.setData()` swaps nodes without updating it** (undo/redo of a re-attached end); repaired in the edge setData hook. | 🟢 runtime |
| `node.setIsEditing(bool)` | Edit mode toggle. Text cards edit inside an `iframe.embed-iframe` whose `<body>` carries our body classes and stylesheet but not node attributes → `data-opc-*` are mirrored to it. | 🟢 runtime |
| `node.updateBreakpoint(show)` (base and content subclasses), `node.isContentMounted` | Mounts/unmounts content when crossing the zoom breakpoint; called every frame for attached nodes. | 🟢 runtime |
| `node.zIndex`, `renderZIndex()`, `canvas.zIndexCounter` | Stacking; `getData()` sorts nodes by zIndex, so changes persist. Groups compute zIndex from area. | 🟢 runtime |
| `edge.updatePath()`, `edge.path.{display,interaction}`, `edge.fromLineEnd/toLineEnd.el`, `edge.bezier` | Path drawing; line ends are recreated when the end type changes; `bezier` is only read by `getCenter()` (label and toolbar position). | 🟢 runtime |
| `canvas.setReadonly(bool)`, `canvas.options.defaultWheelBehavior` | Read-only mode; wheel meaning (pan/zoom). | 🟢 runtime |
| workspace events `canvas:node-menu`, `canvas:edge-menu`, `canvas:selection-menu` | Context menus `(menu, item)` / `(menu, canvas)`. | 🟢 runtime |
| `view.scope` | The canvas view's keymap scope (Mod+Z etc.); we register Mod+F there. | 🟢 runtime |
| `view.setEphemeralState({subpath})` | Receives `#subpath` when a link opens the canvas. | 🟢 runtime |
| `app.metadataCache.getCache(path)` / `iterateFileCache(cb)` | Returns `{}` for non-markdown files; we answer for `.canvas` from our in-memory index. | 🟢 runtime |
| `app.metadataCache.getBacklinksForFile`, `resolvedLinks`, `linkUpdaters.canvas` | Already include canvas references (core canvas index). | 🟢 runtime |
| `app.internalPlugins.plugins.canvas.instance.index.getForPath(path)` | Core canvas index: `{ embeds: [{file, subpath}], caches: {nodeId: CachedMetadata} }`. | 🟢 runtime |
| `app.embedRegistry.embedByExtension.canvas(ctx, file, subpath)` | Embed factory for `![[x.canvas…]]`; returns a Component with `loadFile()`. | 🟢 runtime |
| `file-properties` view: `isSupportedFile`, `readSupportedFile`, `saveFrontmatter(fm)`, `updateFrontmatter`, `update` | Core File properties pane; only writes markdown (safe for canvases). We extend it to canvases. | 🟢 runtime |
| `app.fileManager.processFrontMatter(canvasFile)` | No-op on `.canvas` files (verified: file unchanged). | 🟢 runtime |
| `window.electron.remote.dialog.showSaveDialog` | Desktop save dialog used by image export. | 🟢 runtime |
| SVG `<foreignObject>` → `<img>` → `<canvas>` | Not tainted with a `data:` URL; **tainted with a `blob:` URL**. | 🟢 runtime |

## Phase 5 additions

| Member | What it does | Status |
|---|---|---|
| `node.onPointerdown(evt)` on `containerEl` | Starts the drag (mouse only); selection happens on `click` on `nodeEl`. Our ink/line SVGs sit beside `containerEl`, so their `pointerdown` is forwarded to it; the click bubbles to `nodeEl` by itself. | 🟢 runtime |
| `canvas.onPointerdown` on `wrapperEl` | Starts drag-to-select only when the target is the wrapper itself, so overlays and handles need no special care. | 🟢 source |
| `node.aspectRatio` | Kept during resize when non-zero. On image load the core sets it to the image's own ratio and refits the card (`resize` + `overrideHistory`). Image crop intercepts that first `moveAndResize`, switches to the cropped ratio and keeps the stored size. | 🟢 runtime |
| `canvas.markDirty(item)` → next animation frame → `item.render()` | `edge.render()` calls `updatePath()`. Frames don't run while the window is hidden (seen in automated runs), so drags call `edge.updatePath()` directly. | 🟢 runtime |
| `canvas.requestSave()` → `requestPushHistory` (250 ms debounce) | A gesture that writes with `{ history: false }` on every move and calls `requestSave()` once at the end is one undo step. | 🟢 runtime |
| `view.scope.handleKey` stops at the first matching handler that returns a value or has a key; a catch-all (`null`, `null`) handler returning `undefined` lets the key go on | Every canvas shortcut goes through one catch-all handler per view, put first in `scope.keys` (`CanvasUi.addCanvasKey`, keys from `core/shortcuts`): it turns the press into a combo, runs the shortcuts bound to it by priority (sticky notes before the mind map) and returns `false` when one handled it, `undefined` otherwise, so the canvas' own keys and Obsidian's hotkeys still get unhandled presses. Keys are read on every press: a change in the Shortcuts window works at once. | 🟢 runtime |

## Phase 6 additions

| Member | What it does | Status |
|---|---|---|
| `canvas.markViewportChanged()` | Called by every pan/zoom (`setViewport`, `panTo`, `panBy`, `zoomBy`, wheel, touch). The minimap patches it to schedule a redraw. | 🟢 runtime |
| `canvas.x`, `canvas.y` | World coordinates of the view's center; `panTo(x, y)` sets them. | 🟢 runtime |
| `.canvas-controls > .canvas-control-group.mod-raised > .canvas-control-item` | The right-side control bar; we append our own groups (minimap, frames) and remove them on disable. | 🟢 runtime |
| `app.viewRegistry.unregisterView(type)` | Lets a module register a workspace view and remove it again when disabled (`ModuleContext.registerView`). | 🟢 runtime |

## Phase 8 additions (performance and RTL)

| Member | What it does | Status |
|---|---|---|
| Canvas frame loop (`requestFrame` → rAF) | Animates `x`/`y`/`zoom` toward `tx`/`ty`/`tZoom` over several frames, applies the transform, then calls `virtualize()` **every frame**. `markViewportChanged()` only starts an animation, so per-frame work hooks `virtualize` (`canvas-frame` hook, `canvas-virtualize` interceptor). | 🟢 runtime |
| `canvas.virtualize()` | Attaches/detaches cards entering/leaving the view (≤ 10 new per frame) and measures the viewport (`getViewportBBox()` → DOM read). The LOD renderer defers it while the view moves. | 🟢 runtime |
| `canvas.getViewportBBox()` | Measures the wrapper (forced layout). Compute the view from `x`, `y`, `scale` and an observed size instead in per-frame code. | 🟢 runtime |
| `menu.render()` | Called every frame while something is selected; positions the toolbar with `getBoundingClientRect` (forced layout) — a core cost, not ours. | 🟢 runtime |
| `wrapperEl.mod-zoomed-out` | Core class when zoomed far out; we drop hover-only elements from the layout with it. | 🟢 runtime |
| Cards in `direction: rtl` | Cards are absolutely positioned without left/right; in an RTL container their static position flips. The transformed `.canvas` layer must stay LTR (direction module); text direction is applied to card content. | 🟢 runtime |
| `p[dir=auto]`, `li[dir=auto]` | The core marks each paragraph and list item for per-paragraph direction, but not the list; `:dir()` + `:has()` mirror lists. | 🟢 runtime |
| `menu.dom` (Menu) after `showAtPosition` | The core gives `.menu` `max-height: 100%` but opens it `top` px down, so long menus run past the window's bottom. `src/ui/menu-fit.ts` caps the height to the visible area (visual viewport, safe-area insets) after canvas menus open. | 🟢 runtime |
| `canvas.zoomToFit()` | Fits `nodes` (all of them). Pages patch it to fit the page shown. | 🟢 runtime |
| `canvas.getEdgesForNode(node)` + `removeEdge` / `importData` | Re-pointing edges when a branch moves to a page (edges are re-created with the new end). | 🟢 runtime |
| 2D canvas `font` setter / `fillText` | Resolve the font against computed style: inside a frame with pending DOM changes this forces a full style pass. Set the font once per context state. | 🟢 runtime |

## Auto-link and text pages additions

| Member | What it does | Status |
|---|---|---|
| Links in canvas text cards | The core canvas index parses text cards like notes, so `[[links]]` in them reach `resolvedLinks`, `getBacklinksForFile`, the backlinks pane and the graph. Auto-link only has to write real links. | 🟢 runtime |
| `getBacklinksForFile(file).data` | A `Map` in 1.14, not a plain object: `Object.keys` on it is empty even when backlinks exist. | 🟢 runtime |
| `window.electron.remote.getCurrentWebContents().printToPDF(options)` | Prints the window. Used by the text pages PDF: the pages go in a `.print` element under `body`, which core print styles show alone. Desktop only. | 🟢 runtime |


## Feedback round 7 additions

- `canvas.getZIndex()` sets `cardMenuEl.style.zIndex` and `canvasControlsEl.style.zIndex` to
  `zIndexCounter + 1` and the selection menu to `+3`: on a board with few cards that is ~10–15.
  `.canvas` has a transform (its own stacking context), so tool overlays only need `z-index: 1`
  to sit above every card and below every bar.
- A tab that opens another canvas keeps its `canvas` object (only `data-load` fires): per-file
  state (the walk) must check the file.
- Reading view: `previewMode.renderer.sections[]` has `el`, `start.line`, `lines`; post
  processors don't run again on `rerender(true)` for cached sections.
- A canvas restored with the workspace at startup can load before the plugin's hooks, so it sends
  no `data-load`; its first `canvas-frame` with a file is the place to restore it.
- Module contexts can add editor extensions (`registerEditorExtension`): the module manager
  registers one shared array with the plugin and calls `workspace.updateOptions()` on changes.

## Smart groups, paragraph indent, note font size (verified at runtime in Obsidian 1.15.0)

| Member | What it does | Status |
|---|---|---|
| `canvas.updateSelection(fn)` | Every selection change (`select`, `selectOnly`, `selectAll`, `deselectAll`, box select, `handleSelectionDrag`'s `selectOnly` on an unselected card) runs through it. Smart groups wrap `fn` and add the rest of a group **inside** it, so the toolbar and every listener see the whole group. | 🟢 runtime |
| `canvas.handleSelectionDrag` | Drags every node in `selection` (plus the contents of native groups), so a selection widened by smart groups moves as one with no extra code. | 🟢 runtime |
| `view.scope` + a matched key | A scope handler that matched a combo keeps the key even when it returns `true`: the global hotkey (e.g. Ctrl/Cmd+G → graph view) no longer runs. A canvas key with nothing to do runs the command bound to the combo itself (`runHotkeyCommand`). | 🟢 runtime |
| `app.hotkeyManager.bakedHotkeys` / `bakedIds` | Parallel arrays of every effective hotkey (`modifiers` like `"Ctrl,Shift"`, `key` like `"G"`) and its command id. | 🟢 runtime |
| `--font-text-size` / `--font-preferred-size` | Note text in Live Preview, Source mode and Reading mode is sized from `--font-preferred-size`, which `<body>` derives from `--font-text-size` (× `--preferred-text-scale` on mobile). Both are resolved on `<body>`, so a per-note size must redefine both on the note view. | 🟢 runtime |

## Feedback round 8 additions (verified at runtime in Obsidian 1.15.0)

- A text card's reading view on the board: `.canvas-node > .canvas-node-container >
  .canvas-node-content.markdown-embed > .markdown-embed-content > .markdown-preview-view` (flex
  column; `::before` / `::after` grow and center the text vertically; `scrollbar-gutter: stable`),
  then `.markdown-preview-sizer` with a `.markdown-preview-pusher` and one `div.el-<tag>` per block.
  The reading view adds `span.list-bullet` to `ul > li`, `ul.has-list-bullet`, fold arrows
  (`.heading-collapse-indicator`, `.list-collapse-indicator`, icon `right-triangle`) and a `dir` on
  each table wrapper and cell. `MarkdownRenderer.render` adds none of these, so the column view's
  actual-size cards add them (`wrapBlocks`) to lay text out exactly as the board does.
- An image card: `.canvas-node-content.media-embed.image-embed.is-loaded > img`.
- `canvas.undo()` then `history.data.length = history.current + 1` drops a step without a redo.
- Obsidian's `right-triangle` icon points down; folded items rotate it by -90° (+90° in RTL).
- With a sidebar leaf (or a mobile drawer) active, `getActiveViewOfType(MarkdownView)` is null
  while `workspace.getActiveFile()` and `activeEditor` still name the note.
- Touch double-taps produce no `dblclick` on canvas cards; a long press on a card of a
  multi-selection opens the selection's menu (`canvas:selection-menu`), not the node's.

## Feedback round 12 additions (verified at runtime in Obsidian 1.15.0)

- `canvas.quickSettingsButton`: the gear of the side controls; its click (bound by the core)
  shows the menu built by `canvas.showQuickSettingsMenu(menu)` (snap to grid, snap to objects,
  read-only, plus items plugins add). A capture `click` listener that stops the event keeps the
  core from opening it; dispatching a `click` lets it through again.
- The help control (`svg.lucide-help-circle`) opens `.modal.mod-canvas-help` (the core key list).
- `app.setting.open()` + `app.setting.openTabById(id)` open the settings on a tab (a plugin's id,
  or "hotkeys"). Settings may open in a popout window (`app.setting.popout`), so the main
  window's DOM doesn't show them.
- Modals of this version have their close button as `.modal-header-button`, not
  `.modal-close-button`.
- `app.hotkeyManager`: `getHotkeys(id)` (custom keys, `undefined` when not customized),
  `getDefaultHotkeys(id)`, `setHotkeys(id, list)`, `removeHotkeys(id)` (back to default),
  `save()` (writes `.obsidian/hotkeys.json`), `bake()`. Hotkeys are `{ modifiers: string[], key }`
  with modifiers "Mod", "Ctrl", "Meta", "Alt", "Shift".
- `Scope.handleKey`: for each registered key that matches, calls it; returns its result if it is
  not `undefined` or if the entry has a key or modifiers, else goes on (then to the parent scope).
- Card layout: `.canvas-node-container` is `display: flex` (row) and `.canvas-node-content` is a
  `flex: 0 1 auto` item as wide as its content. An image taken out of flow (absolute) leaves the
  content box 0 px wide unless it gets a width of its own (image-crop).
- `Menu.prototype.showAtPosition(pos, doc?)` is what every menu goes through (also
  `showAtMouseEvent` and the long press on touch); the menu's element is `menu.dom`
  (`.menu > .menu-grabber + .menu-scroll > .menu-group > .menu-item > .menu-item-icon +
  .menu-item-title`, `.menu-separator` between groups; `.menu-item.selected` is the keyboard /
  pointer highlight, `.is-warning` the red items). `menu.parentEl` is set by `setParentElement`.
- Popout windows (and the settings popout) copy the main body's classes, theme classes included;
  `<style>` elements added to the main `document.head` are not copied: add them per window.
- `Menu.sort()` orders items by `menu.sections` (a known list; an unknown section is appended in the
  order first seen) and puts separators between sections. `menu.items` holds `MenuItem`s
  (`titleEl`, `iconEl`, `dom`, `section`) and separators; filtering it before the menu shows takes
  items out cleanly.
- The ⋮ (more options) menu of a file view fires `workspace "file-menu"` with source
  "more-options" and the leaf; the button is a `.view-action` in `.view-header` with a
  `lucide-more-vertical` icon.

## Card tools, badges and boards from notes (verified at runtime in Obsidian 1.15.1)

- **The resize strips are not in the card.** `.canvas-node-interaction-layer` sits above every card
  and follows the hovered one; its `.canvas-node-resizer` strips are 20 screen px, half outside the
  edge. A badge on a card's edge can't win with `z-index`: use `pressThrough(canvas, selector)`
  (`src/modules/shared.ts`). `element.click()` in a test doesn't show the problem, real mouse input does.
- `--canvas-color` is a full color in 1.15 (it was an `r, g, b` triple before).
- The callback of `ctx.onCanvas` returns a cleanup function or nothing. An arrow function that
  returns a number (`() => timer = …`) fails at clean-up time.
- The settings open in a window of their own: `activeDocument` can be another document than the board's.
- Image cards: the core sets `src` again when the file changes. `performance/images.ts` keeps the
  original address in `data-opc-original`; exports read it from there.

## Boards inside notes, icon libraries (verified at runtime in Obsidian 1.15)

- **A canvas view works in a `WorkspaceLeaf` that is in no split.** It is not in `getLeavesOfType`, is
  never active, and `leaf.detach()` cleans it up. `note-views/live.ts` makes one per box, read-only,
  with saving switched off, so it can never write the board's file.
- **Guests:** such a board is given to the tracker with `ctx.hostGuest(view)`. Only modules with
  `guests: true` (how a board *looks*) get it in `onCanvas` and `on`; card decorators always run. It is
  not in `ctx.canvases()`.
- **Embeds** come from `app.embedRegistry.embedByExtension.canvas(ctx, file, subpath)`. In Live Preview
  the element has no `width`/`height` when it is made (the size is read from the link's text); in reading
  view and callouts it has them.
- **Notes restored at start-up are drawn before the modules start** (they start when the layout is
  ready). `core/early-embeds.ts` holds embedded canvases until then.
- **Own drags and `pointer-events`:** a panel that turns `pointer-events: none` in the middle of a press
  makes Chromium start a native drag of whatever link or file is behind it. Let presses through only
  for the hit test at the end.
- rough.js fills curves, polygons and paths with `evenodd` but ellipses with `nonzero` (their outline
  goes round twice, so `evenodd` leaves them empty). Its own SVG output gets this wrong.
