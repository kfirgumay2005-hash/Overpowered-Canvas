# The `x-opc` data schema

Canvas files stay **JSON Canvas 1.0**. Everything this plugin adds lives in one namespaced
property, `"x-opc"`, on nodes, edges and the file root. Types: `src/data/schema.ts`.
Validation: `src/data/validate.ts`. Current version: **1**.

## Rules

1. **Standard node types only.** Sticky notes, shapes, free lines and ink are stored as `text`
   (or `group`) nodes with `x-opc.kind`. Vanilla Obsidian drops nodes of unknown types on save
   (see INTERNALS.md → `importData`), so a custom type would lose data.
2. **Only non-default values are stored.** Defaults are listed in `NODE_DEFAULTS` /
   `EDGE_DEFAULTS`; writing a default removes the field, and an empty `x-opc` removes the key.
3. **Immutable writes.** Never mutate an `x-opc` object in place — undo snapshots share it.
   All writes go through `ctx.data.node(n).set(patch)` / `.edge(e)` / `.root(canvas)`.
4. **Validated both ways.** Reads drop invalid fields (modules only see clean data). Writes
   throw on invalid values, which rolls back the whole transaction.
5. **Unknown fields are kept.** A field this version doesn't know (written by a newer version)
   is never removed by a write.
6. **Graceful fallback in vanilla Obsidian.** Where a standard field can approximate our data,
   we write it too — e.g. a custom arrow style also sets `fromEnd`/`toEnd` to `arrow`/`none`.
   Text alignment is logical (`start`/`center`/`end`) so it stays correct in RTL.
7. **Mind-map structure is not stored**; parent/child is derived from edge direction.

## Versioning and migrations

- The root carries `"x-opc": { "v": <n> }` once any root data exists. A file with no root
  object is treated as the current version.
- A migration upgrades a whole file from `v` to `v + 1` (`src/data/migrations/`), is pure,
  and has unit tests. Files are migrated in memory on load and written back on the next save.
- A file from a **newer** version is read but never written: every write is refused and the
  user gets a notice (data safety).

## Types (version 1)

```ts
interface OpcRoot {                       // file root "x-opc"
  v: 1;
  frontmatter?: Record<string, unknown>;  // canvas properties (tags, aliases, cssclasses, …)
  dir?: "ltr" | "rtl" | "auto";           // overrides the global direction
  presentation?: {
    start?: string; last?: string;        // slides along edges: start slide, where it last stopped
    layers?: {                            // presentation by layers (absent: every layer shown, bottom to top)
      steps?: { layer: string; reveal?: "accumulate" | "replace"; camera?: "keep" | "layer" | "canvas" }[];
      reveal?: "accumulate" | "replace";  // default for steps without their own; default "accumulate"
      camera?: "keep" | "layer" | "canvas"; // default "canvas"
      base?: string[];                    // layer ids shown throughout (never also a step)
    };
  };
  frameOrder?: string[];                  // group ids, Frames panel order
  layers?: { id: string; name: string; hidden?: boolean; locked?: boolean }[];  // bottom to top
  activeLayer?: string;                   // layer id that new items go to
  mapLayouts?: Record<string, MapLayout>; // root card id → layout last applied to its map (Auto layout,
                                          // or built from a note); a card dropped into the map re-arranges it
  pages?: { id: string; anchor: string; root: string; parent?: string }[];
                                          // Pages: `anchor` = the card left in the parent page (absent parent =
                                          // main page), `root` = the page's first card (a copy of the anchor)
  childOrder?: Record<string, string[]>;  // parent card id → its children in outline order (sibling order).
                                          // Written by drops on "Add as child / sibling", Tab / Enter, the column
                                          // view's + buttons, a hand move among siblings, a radial layout and a
                                          // note's outline; read by every layout, the walk, the column view and
                                          // the Markdown export. Children it doesn't name keep their board place.
                                          // Not copied into a note's data block (the outline is the order).
  tocLayouts?: Record<string, {           // Table of contents, free arrangement: parent card id (or
    rows: { id: string; tree: TocTree; color?: string; width?: number; line?: "solid" | "dashed" | "dotted"; radius?: number }[][];
                                          // ("page:<id>", "page:" = main page's top level). Outline: color = canvas color
                                          // "1"–"6", theme slot "7"–"32" or "#rrggbb"; width / radius px (absent: settings)
  }>;                                     // → rows of cells; a block is one cell or a cell group (outline color
                                          // "1"–"6" or "#rrggbb"). TocTree = card id | { dir: "row" | "col";
                                          // items: TocTree[]; group?: { id; color?; width?; line?; radius? } } (cells
                                          // beside / below each other; with `group`: a sub-group, its own
                                          // outline inside the block's group, nested at any depth).
  tocLocked?: boolean;                    // table of contents: layout locked (no cell or group moves)
  inkEmbeds?: Record<string, string[]>;   // drawing embeds: SVG file path → the drawing cards it shows; the
                                          // file is written again when one of them changes (drawing module)
  paper?: {                               // page format (paper module); absent = the infinite canvas
    format: "A3" | "A4" | "A5" | "Letter" | "Legal" | "custom";
    landscape?: boolean;
    width?: number; height?: number;      // custom size, millimetres (50–2000)
    stacks?: Record<string, { x: number; y: number; count?: number }>;
                                          // page of the canvas ("" = main) → top-left of its stack of sheets
                                          // (board px, 1 mm = 96/25.4 px) and sheets added by hand
  };
  views?: { id: string; name: string; x: number; y: number; zoom: number; page?: string }[];
                                          // saved views, in the order they are listed (absent page = main page)
  background?: { color?: string; image?: string; fit?: "cover" | "contain" | "tile"; opacity?: number };
                                          // the board's own background; image = vault path, opacity 0–1 of it
}

// "right" | "left" | "down" | "up" | "balanced" | "radial" | "layered-right" | "layered-left" |
// "layered-down" | "layered-up" | "grid". "right"/"left" are logical (mirrored in RTL canvases).
// Written by Auto layout and by Canvas ⇄ Markdown; read when a note changes a map's structure,
// so the map is re-arranged the same way. A map without an entry is hand-arranged.

interface OpcNode {
  kind?: "sticky" | "shape" | "line" | "ink" | "text" | "guide";  // absent = ordinary node
  shape?: FlowchartShape | StandaloneShape;
  border?: "solid" | "dotted" | "dashed" | "none";
  align?: "start" | "center" | "end";
  valign?: "top" | "middle" | "bottom";   // absent = top (stickies: middle)
  fontSize?: number;                      // text size in px (6–200); absent = the canvas's size
  header?: number;                        // header card: a heading in the Markdown note; 0 = automatic level,
                                          // -1 = never a header (wins over the automatic header rules),
                                          // 1–6 = its own (only deeper than automatic). Text starting with
                                          // "## " counts as a header too, at that level.
  dir?: "ltr" | "rtl" | "auto";
  autoResize?: boolean;                   // grow in height with the text
  autoWidth?: boolean;                    // grow in width (no wrapping) and height
  autoFit?: boolean;                      // width fits the text up to the auto-resize max width, then wraps; height follows
  anchor?: string;                        // ink carriers: id of the card the strokes are drawn on (moves / copies / deletes with it)
  drawingCard?: boolean;                  // a card made for a drawing ("Embed into a new card"): ink stuck to it stretches with it
  locked?: boolean; breakpoint?: number; collapsed?: boolean;
  styles?: Record<string, string>;        // custom style attributes → data-* attributes
  fill?: string; stroke?: string; strokeWidth?: number; opacity?: number; rotation?: number;
  line?: { points: [number, number][]; from?: Attach; to?: Attach; startArrow?: ArrowStyle; endArrow?: ArrowStyle };
  sticky?: { author?: string; created?: number; footer?: boolean };
  crop?: { x: number; y: number; w: number; h: number };   // normalized 0–1
  pdf?: { pinned: boolean };              // the page itself is the standard `subpath`
  portal?: { open: boolean };
  kanban?: { key: string; value: string };
  query?: { tags?: string[]; folder?: string; properties?: { key: string; value?: string }[]; linksTo?: string[]; auto?: boolean };
  queryOwner?: string;
  strokes?: Stroke[];                     // only on kind: "ink"
  guide?: { axis: "h" | "v"; angle?: number; width: number };  // only on kind: "guide"; angle 0–180°, clockwise
  layer?: string;                         // layer id; absent or unknown = bottom layer
  page?: string;                          // page id (root `pages`); absent = the main page
  slide?: boolean;                        // a presentation slide (group)
  revealLayers?: string[];                // layer ids revealed when a presentation (edges, frames) reaches this card
  smartGroup?: string;                    // smart group id: cards sharing it select and move as one
                                          // (no frame); copies get a fresh id, a lone copy none
  comments?: { id: string; text: string; created: number; author?: string; done?: boolean;
    replies?: { id: string; text: string; created: number; author?: string }[] }[];  // created = Unix ms
  effect?: "glow" | "neon" | "shadow" | "glass" | "aurora" | "pulse";
  effectColors?: { "1"?: string; … "5"?: string };  // "#rrggbb" of its parts; absent: its own colors
  symbolColors?: { lines?, body?, names?, numbers?, label?: string };  // "#rrggbb", of a circuit symbol
  live?: "daily";                         // a note card that always shows today's daily note
  preview?: { title: string; description?: string; site?: string; image?: string };
                                          // link cards: shown instead of the live page; image = https address
  sticker?: boolean;                      // a picture without a card around it
  partsList?: boolean;                    // the parts list of the board's circuit, updated in place
  symbol?: {                              // a circuit symbol of a KiCad library (always a sticker too)
    w: number; h: number;                 // the size its pins are measured in
    pins: [id: string, x: number, y: number, side: "top" | "right" | "bottom" | "left"][];
    lib: string; name: string; unit?: number; // its library file and name there, to draw it turned
    turn?: 90 | 180 | 270; mirror?: boolean;  // mirrored first, then turned clockwise
    label?: string; value?: string;       // written beside it: "R1", "10k"
    nc?: string[];                        // pins meant to stay unconnected
    joint?: boolean;                      // a dot where wires meet; its four pins are in one place
  };
}

interface OpcEdge {
  path?: "solid" | "dotted" | "short-dashed" | "long-dashed";
  arrows?: { from?: ArrowStyle; to?: ArrowStyle };
  route?: "bezier" | "straight" | "orthogonal" | "astar";
  waypoints?: [number, number][];         // absolute; override `route`
  labelT?: number;                        // 0–1 along the path
  floating?: { from?: boolean; to?: boolean };
  pins?: { from?: string; to?: string };  // the pins of circuit symbols its ends are on (a wire)
  order?: number;                         // presentation order
  portalTarget?: { end: "from" | "to"; nodeId: string };
  styles?: Record<string, string>;
  auto?: boolean;                         // made by auto-edges from a frontmatter property
  bent?: boolean;                         // `route` was set by auto layout (no clear side); a later layout may clear it
  flow?: "dots" | "dashes";               // moving marks along the edge, in its direction
  flowColors?: { "1"?: string };          // "#rrggbb"
}

interface Stroke {
  id: string; tool: "pen" | "pencil" | "marker" | "highlighter";
  color: string; size: number; opacity?: number; smoothing?: number; locked?: boolean;
  uniform?: boolean; // drawn without pressure sensitivity: one width all along
  pts: number[];   // flat [x, y, pressure, …] relative to the carrier node
  tilt?: number[]; // flat [tiltX, tiltY, …], one pair per point
}
```

Flowchart shapes: `terminal`, `process`, `decision`, `input-output`, `on-page-reference`,
`predefined-process`, `document`, `database`, `pill`.
Standalone shapes: `rectangle`, `rounded-rectangle`, `ellipse`, `diamond`, `triangle`,
`parallelogram`, `trapezoid`, `pentagon`, `hexagon`, `octagon`, `star`, `cross`, `heart`,
`cylinder`, `cloud`, `speech-bubble`, `callout`, `block-arrow-left|right|up|down|double`.
Arrow styles: `triangle`, `triangle-outline`, `halved-triangle`, `thin-triangle`, `diamond`,
`diamond-outline`, `circle`, `circle-outline`, `blunted`, `none`.

## Example

```json
{
  "nodes": [
    { "id": "a1", "type": "text", "text": "Start", "x": 0, "y": 0, "width": 240, "height": 80,
      "x-opc": { "shape": "terminal", "border": "dashed" } },
    { "id": "s1", "type": "text", "text": "Idea", "x": 300, "y": 0, "width": 200, "height": 200, "color": "#ffd43b",
      "x-opc": { "kind": "sticky", "sticky": { "created": 1760425200000 } } }
  ],
  "edges": [
    { "id": "e1", "fromNode": "a1", "fromSide": "right", "toNode": "s1", "toSide": "left", "toEnd": "arrow",
      "x-opc": { "arrows": { "to": "diamond" }, "route": "orthogonal", "labelT": 0.3 } }
  ],
  "x-opc": { "v": 1, "dir": "rtl", "frontmatter": { "tags": ["project"] } }
}
```

## Node kinds (Phase 5)

All kinds are `text` nodes, so vanilla Obsidian and other JSON Canvas apps still load them.

| kind | Stored | Without the plugin |
|---|---|---|
| `ink` | `strokes` (points relative to the node). Text is `✏️`. The node box always wraps its strokes (re-fitted after every edit). | A small card with ✏️ |
| `line` | `line.points` relative to the node, `from`/`to` attachments, arrowheads; `strokeWidth`; color in the standard `color` field. | An empty card where the line was |
| `shape` | `shape`, `fill` (`"solid"`, `"none"`, a hex color; absent = light tint), `strokeWidth`, `opacity`, `rotation`; color in `color`. | A card with the shape's text |
| `sticky` | Color in `color` (hex, any color), optional `sticky: { author, created, footer }`. | A colored card |
| `text` | Floating text: an ordinary text card drawn without background or border, usually with `autoWidth`. | An ordinary text card |
| `guide` | Infinite line: `guide: { axis, width }`, color in `color`. The node is a small handle on the line; the line itself is drawn across the whole board. | A small empty card |

Other Phase 5 fields: `crop` on image file nodes (normalized rectangle; the image file is never
changed) and `locked` on any node.

**Decision on stroke storage:** strokes live on ink carrier nodes, not on the root. Carriers
take part in z-order, culling, copy/paste, selection and undo like any card. By default every
stroke gets its own carrier, so strokes select, move and resize on their own (resizing a carrier
by hand scales its strokes). With the drawing setting `groupStrokes` on, a new stroke joins the
topmost unlocked carrier within 60 px instead. The command *Split drawings into separate strokes*
turns carriers holding several strokes into one carrier per stroke.

## Existing Advanced Canvas data

Files edited by Advanced Canvas contain its own keys (root `metadata`, edge `fromFloating`, …).
They are left untouched: we neither read nor convert them, and our writes never remove them.
