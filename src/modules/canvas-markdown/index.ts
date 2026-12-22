import { FuzzySuggestModal, MarkdownView, Modal, Notice, Setting, SuggestModal, TFile, normalizePath, type App, type ItemView, type MenuItem, type WorkspaceLeaf } from "obsidian";
import { autoHeadersHost, type AutoHeaders } from "./headers";
import { defineModule, type ModuleContext } from "../../core/module";
import type { CanvasFileData } from "../../data/json-canvas";
import { MAP_LAYOUTS, type MapLayout } from "../../data/schema";
import type { I18nKey, Translate } from "../../i18n";
import type { CanvasLike, CanvasNodeLike, CanvasViewLike, Point } from "../../internals/types";
import { mergeWithDefaults } from "../../settings/settings";
import { disposeElk, getElk } from "../auto-layout/engine";
import { descendants } from "../mindmap/tree";
import { canvasDirection, mutate, nodeType, randomId, selectedNodes } from "../shared";
import { applyNote, type ApplyOptions, type ApplyResult } from "./apply";
import { matchOutline } from "./match";
import { exportClean, exportNote, readOptions, rootMapLayouts, splitNote, type SplitNote } from "./note";
import { countItems, isOutline, parseOutline, stripFrontmatter, writeOutline } from "./outline";
import { DataStore } from "./store";
import { PagedNotes } from "./paged-view";
import { enablePackedReading } from "./packed-view";
import { enableHeaderCards } from "./header-ui";
import { ChoiceModal } from "../../ui/choice-modal";
import { pagesHost } from "../pages/api";
import { viewMemory } from "../../core/view-memory";
import { buildStructure, childOrderOf } from "./structure";
import { TUTORIAL_KEY } from "../../tutorials/runner";
import { logError } from "../../core/log";
import { switchButtonHost, type SwitchButtonMode } from "./api";

interface CanvasMarkdownSettings {
	indent: "tab" | "4" | "2";
	layout: MapLayout;
	pasteOutlines: boolean;
	/** Where the switch button shows in the view header. */
	button: SwitchButtonMode;
	/** Where a note's canvas data is kept: a separate file (clean note) or inside the note. */
	storage: "file" | "note";
	/** A canvas with pages becomes a note with pages (one at a time), or one long note. */
	pages: "paged" | "flat";
	/** The first level under each heading as plain lines (no bullet), deeper levels as bullets. */
	plainFirst: boolean;
	/** Automatic headers: cards with at least N children, or down to depth N, become headings. */
	autoHeaders: "off" | "children" | "depth";
	/** N of the children rule. */
	autoHeaderChildren: number;
	/** N of the depth rule (a map's first card is depth 1). */
	autoHeaderDepth: number;
}

const BUTTONS: CanvasMarkdownSettings["button"][] = ["all", "canvas", "off"];
const STORAGES: CanvasMarkdownSettings["storage"][] = ["file", "note"];
const PAGE_MODES: CanvasMarkdownSettings["pages"][] = ["paged", "flat"];
/** Class of the header switch button (tutorials point at it). */
export const SWITCH_BUTTON_CLASS = "opc-markdown-switch";

/** Layouts offered for new maps (the auto layout's mind-map directions). */
const NEW_MAP_LAYOUTS: MapLayout[] = ["right", "left", "down", "up", "balanced", "radial", "condensed"];
const INDENTS: Record<CanvasMarkdownSettings["indent"], string> = { tab: "\t", "4": "    ", "2": "  " };

class NotePicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		t: Translate,
		private readonly onPick: (file: TFile) => void,
	) {
		super(app);
		this.setPlaceholder(t("canvasMarkdown.pickNote"));
	}
	getItems(): TFile[] {
		return this.app.vault.getMarkdownFiles();
	}
	getItemText(file: TFile): string {
		return file.path;
	}
	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

/** Picks the layout of a new mind map (the setting's layout first). */
class LayoutPicker extends SuggestModal<MapLayout> {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly first: MapLayout,
		private readonly onPick: (layout: MapLayout) => void,
	) {
		super(app);
		this.setPlaceholder(t("canvasMarkdown.pickLayout"));
	}
	getSuggestions(query: string): MapLayout[] {
		const all = [this.first, ...NEW_MAP_LAYOUTS.filter((l) => l !== this.first)];
		const q = query.toLowerCase();
		return all.filter((l) => this.label(l).toLowerCase().includes(q));
	}
	private label(l: MapLayout): string {
		return this.t(`autoLayout.direction.${l}` as I18nKey);
	}
	renderSuggestion(l: MapLayout, el: HTMLElement): void {
		el.setText(this.label(l));
	}
	onChooseSuggestion(l: MapLayout): void {
		this.onPick(l);
	}
}

/** Asks what to do with an existing note that isn't linked to the canvas. */
class ReplaceModal extends Modal {
	private answered = false;
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly name: string,
		private readonly onAnswer: (choice: "replace" | "separate" | null) => void,
	) {
		super(app);
	}
	override onOpen(): void {
		const { t } = this;
		this.setTitle(t("canvasMarkdown.replace.title"));
		this.contentEl.createEl("p", { text: t("canvasMarkdown.replace.desc", { name: this.name }) });
		const answer = (choice: "replace" | "separate" | null) => {
			this.answered = true;
			this.close();
			this.onAnswer(choice);
		};
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => answer(null)))
			.addButton((b) => b.setButtonText(t("canvasMarkdown.replace.separate")).onClick(() => answer("separate")))
			.addButton((b) => b.setButtonText(t("canvasMarkdown.replace.replace")).setDestructive().onClick(() => answer("replace")));
	}
	override onClose(): void {
		this.contentEl.empty();
		if (!this.answered) this.onAnswer(null);
	}
}

function siblingPath(file: TFile, extension: string, suffix = ""): string {
	const folder = file.parent && !file.parent.isRoot() ? `${file.parent.path}/` : "";
	return normalizePath(`${folder}${file.basename}${suffix}.${extension}`);
}

function availablePath(app: App, path: string): string {
	if (!app.vault.getAbstractFileByPath(path)) return path;
	const dot = path.lastIndexOf(".");
	for (let i = 2; ; i++) {
		const next = `${path.slice(0, dot)} ${i}${path.slice(dot)}`;
		if (!app.vault.getAbstractFileByPath(next)) return next;
	}
}

/**
 * Canvas ⇄ Markdown: copy a map as an outline, turn outlines and notes into mind maps, and
 * mirror a whole canvas as a Markdown note (outline + hidden layout data) and back, so the
 * same content can be edited as text and as a board.
 */
export const canvasMarkdownModule = defineModule<CanvasMarkdownSettings>({
	id: "canvas-markdown",
	name: "canvasMarkdown.name",
	description: "canvasMarkdown.desc",
	group: "data",
	defaultEnabled: true,
	defaultSettings: { indent: "tab", layout: "right", pasteOutlines: true, button: "all", storage: "file", pages: "paged", plainFirst: false, autoHeaders: "off", autoHeaderChildren: 3, autoHeaderDepth: 3 },
	sanitizeSettings: (raw, defaults) => {
		const s = mergeWithDefaults(raw, defaults);
		return {
			indent: s.indent in INDENTS ? s.indent : defaults.indent,
			layout: (MAP_LAYOUTS as readonly string[]).includes(s.layout) ? s.layout : defaults.layout,
			pasteOutlines: typeof s.pasteOutlines === "boolean" ? s.pasteOutlines : defaults.pasteOutlines,
			button: BUTTONS.includes(s.button) ? s.button : defaults.button,
			storage: STORAGES.includes(s.storage) ? s.storage : defaults.storage,
			pages: PAGE_MODES.includes(s.pages) ? s.pages : defaults.pages,
			plainFirst: typeof s.plainFirst === "boolean" ? s.plainFirst : defaults.plainFirst,
			autoHeaders: s.autoHeaders === "children" || s.autoHeaders === "depth" ? s.autoHeaders : "off",
			autoHeaderChildren: typeof s.autoHeaderChildren === "number" && s.autoHeaderChildren >= 1 && s.autoHeaderChildren <= 50 ? Math.round(s.autoHeaderChildren) : defaults.autoHeaderChildren,
			autoHeaderDepth: typeof s.autoHeaderDepth === "number" && s.autoHeaderDepth >= 1 && s.autoHeaderDepth <= 6 ? Math.round(s.autoHeaderDepth) : defaults.autoHeaderDepth,
		};
	},

	enable(ctx) {
		const app = ctx.app;
		ctx.register(disposeElk);
		const t = ctx.t;
		const store = new DataStore(app, () => ctx.filesFolder());
		// A note's new lines already carry the page they belong to.
		const keepPages = <T>(fn: () => T): T => (pagesHost.api ? pagesHost.api.keepingPages(fn) : fn());
		const indent = () => INDENTS[ctx.settings.indent];
		const rtlOf = (canvas: CanvasLike | null) => (canvas ? canvasDirection(canvas) === "rtl" : getComputedStyle(activeDocument.body).direction === "rtl");

		/** The automatic header rules set (null: off); also told to other views of the outline. */
		const autoHeaders = (): AutoHeaders | null => {
			const s = ctx.settings;
			return s.autoHeaders === "off" ? null : { rule: s.autoHeaders, n: s.autoHeaders === "children" ? s.autoHeaderChildren : s.autoHeaderDepth };
		};
		autoHeadersHost.rules = autoHeaders();
		ctx.onSettingsChange(() => (autoHeadersHost.rules = autoHeaders()));
		ctx.register(() => (autoHeadersHost.rules = null));
		const applyOptions = (canvas: CanvasLike | null, sourcePath: string): ApplyOptions => ({
			autoHeaders: autoHeaders(),
			layout: ctx.settings.layout,
			rtl: rtlOf(canvas),
			spacing: 30,
			levelSpacing: 80,
			newId: () => randomId(),
			resolveFile: (link) => app.metadataCache.getFirstLinkpathDest(link, sourcePath)?.path ?? null,
			textWidth: Math.max(320, canvas?.config.defaultTextNodeDimensions.width ?? 0),
			fileSize: canvas?.config.defaultFileNodeDimensions ?? { width: 400, height: 400 },
		});

		const openCanvasFor = (file: TFile): CanvasLike | null => {
			for (const leaf of app.workspace.getLeavesOfType("canvas")) {
				const view = leaf.view as CanvasViewLike;
				if (view.file === file && view.canvas) return view.canvas;
			}
			return null;
		};

		const readCanvas = async (file: TFile): Promise<CanvasFileData> => {
			const live = openCanvasFor(file);
			if (live) return live.getData();
			const text = await app.vault.read(file);
			return text.trim() ? (JSON.parse(text) as CanvasFileData) : {};
		};

		/** The note's current text, from an open editor when there is one (it may not be saved yet). */
		const readNote = async (file: TFile): Promise<string> => {
			for (const leaf of app.workspace.getLeavesOfType("markdown")) {
				const view = leaf.view;
				if (view instanceof MarkdownView && view.file === file) return view.editor.getValue();
			}
			return app.vault.read(file);
		};

		const fail = (error: unknown) => {
			logError("[overpowered-canvas] canvas-markdown:", error);
			new Notice(t("canvasMarkdown.failed"));
		};

		// ---- Phase 1: copy as outline ----------------------------------------------------

		const outlineOf = (canvas: CanvasLike): { md: string; count: number } => {
			const data = canvas.getData();
			const selected = selectedNodes(canvas);
			let scope: Set<string> | undefined;
			if (selected.length === 1) {
				const edges = (data.edges ?? []).map((e) => ({ from: e.fromNode, to: e.toNode }));
				scope = new Set([selected[0]!.id, ...descendants(edges, selected[0]!.id)]);
			} else if (selected.length > 1) scope = new Set(selected.map((n) => n.id));
			const s = buildStructure(data, { rtl: rtlOf(canvas), freeLabel: t("canvasMarkdown.freeNodes"), scope, autoHeaders: autoHeaders() });
			return { md: s.items.length ? writeOutline(s.items, { indent: indent(), ids: false, plain: ctx.settings.plainFirst }) : "", count: countItems(s.items, "node") };
		};

		const copyOutline = (canvas: CanvasLike) => {
			const { md, count } = outlineOf(canvas);
			if (!count) {
				new Notice(t("canvasMarkdown.nothingToCopy"));
				return;
			}
			navigator.clipboard.writeText(md).then(() => {
				new Notice(t("canvasMarkdown.copied", { count }));
				ctx.events.emit("outline-copied", canvas, count);
			}, fail);
		};

		// ---- Phase 2: outline → mind map --------------------------------------------------

		/**
		 * Adds the outline's maps to the canvas; `at` is the top-left corner (default: view center).
		 * `layout` overrides the setting; with `title`, several top-level items hang under one root
		 * card of that title instead of becoming separate maps.
		 */
		const insertOutline = async (canvas: CanvasLike, md: string, sourcePath: string, at?: Point & { end?: boolean }, opts: { layout?: MapLayout; title?: string } = {}) => {
			if (canvas.readonly) return;
			let { items } = splitNote(md, ctx.settings.plainFirst);
			if (!countItems(items, "node")) {
				new Notice(t("canvasMarkdown.noItems"));
				return;
			}
			if (opts.title && items.filter((i) => i.kind === "node").length > 1) items = [{ kind: "node", text: opts.title, children: items }];
			let result: ApplyResult;
			try {
				result = await applyNote(items, null, null, getElk(), { ...applyOptions(canvas, sourcePath), ...(opts.layout ? { layout: opts.layout } : {}) });
			} catch (error) {
				fail(error);
				return;
			}
			const nodes = result.data.nodes ?? [];
			const minX = Math.min(...nodes.map((n) => n.x));
			const minY = Math.min(...nodes.map((n) => n.y));
			const maxX = Math.max(...nodes.map((n) => n.x + n.width));
			const maxY = Math.max(...nodes.map((n) => n.y + n.height));
			const view = canvas.getViewportBBox();
			// `end`: `at.x` is where the block ends (placing to the left of something).
			const target = at ? { x: at.end ? at.x - (maxX - minX) : at.x, y: at.y } : { x: (view.minX + view.maxX) / 2 - (maxX - minX) / 2, y: (view.minY + view.maxY) / 2 - (maxY - minY) / 2 };
			const dx = Math.round(target.x - minX);
			const dy = Math.round(target.y - minY);
			const moved = nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
			let added: Set<CanvasNodeLike> | undefined;
			const ok = mutate(ctx, canvas, () => {
				added = canvas.importData({ nodes: moved, edges: result.data.edges ?? [] }, false);
				const layouts = rootMapLayouts(result.data);
				if (Object.keys(layouts).length) ctx.data.root(canvas).set({ mapLayouts: { ...(ctx.data.root(canvas).get().mapLayouts ?? {}), ...layouts } });
				const order = childOrderOf(result.data);
				if (Object.keys(order).length) ctx.data.root(canvas).set({ childOrder: { ...(ctx.data.root(canvas).get().childOrder ?? {}), ...(order as Record<string, string[]>) } });
			});
			if (!ok) return;
			if (added?.size) {
				canvas.selectAll(added);
				canvas.zoomToSelection();
			}
			new Notice(t("canvasMarkdown.inserted", { count: nodes.length }));
			ctx.events.emit("outline-inserted", canvas, [...(added ?? [])]);
		};

		const pasteOutline = (canvas: CanvasLike) =>
			navigator.clipboard.readText().then((text) => {
				if (!isOutline(text, 1)) new Notice(t("canvasMarkdown.notOutline"));
				else void insertOutline(canvas, text, canvas.view.file?.path ?? "");
			}, fail);

		const insertNote = (canvas: CanvasLike, file: TFile, at?: Point & { end?: boolean }, layout?: MapLayout) =>
			void readNote(file).then((md) => insertOutline(canvas, md, file.path, at, { layout, title: file.basename }), fail);

		// Pasting an outline onto the board (not into a card) builds a mind map.
		ctx.onCanvas((canvas) => {
			const win = canvas.wrapperEl.win;
			const onPaste = (e: ClipboardEvent) => {
				if (!ctx.settings.pasteOutlines || e.defaultPrevented || canvas.readonly) return;
				if (canvas.wrapperEl.doc.activeElement !== canvas.wrapperEl) return;
				const clip = e.clipboardData;
				if (!clip || clip.files.length > 0 || clip.getData("obsidian/canvas")) return;
				const text = clip.getData("text/plain");
				if (!isOutline(text, 2)) return;
				// The core skips pastes that are already handled.
				e.preventDefault();
				void insertOutline(canvas, text, canvas.view.file?.path ?? "");
			};
			win.addEventListener("paste", onPaste, true);
			return () => win.removeEventListener("paste", onPaste, true);
		});

		// ---- Phase 3: whole canvas ⇄ note ------------------------------------------------

		/**
		 * Writes the canvas as a note; resolves to the note file (or null when cancelled). A canvas
		 * with pages becomes a note with pages, unless `flat` (or the setting) asks for one long note.
		 */
		const exportCanvas = async (file: TFile, flat = ctx.settings.pages === "flat"): Promise<TFile | null> => {
			const data = await readCanvas(file);
			// The note already linked to this canvas, else the one beside it (asking before replacing it).
			const linked = await noteOf(file);
			let path = linked?.path ?? siblingPath(file, "md");
			const found = app.vault.getAbstractFileByPath(path);
			let existing: TFile | null = found instanceof TFile ? found : null;
			let previous = existing ? await readNote(existing) : null;
			if (existing && !linked) {
				const name = existing.basename;
				const choice = await new Promise<"replace" | "separate" | null>((resolve) => new ReplaceModal(app, t, name, resolve).open());
				if (!choice) return null;
				if (choice === "separate") {
					path = availablePath(app, siblingPath(file, "md", ` (${t("canvasMarkdown.outlineSuffix")})`));
					existing = null;
					previous = null;
				}
			}
			const md = await noteText(data, file, path, previous !== null ? stripFrontmatter(previous).frontmatter : "", !flat);
			let note: TFile;
			if (existing instanceof TFile) {
				await app.vault.modify(existing, md);
				note = existing;
			} else note = await app.vault.create(path, md);
			new Notice(t("canvasMarkdown.exported", { name: note.basename }));
			ctx.events.emit("note-exported", file, note);
			return note;
		};

		/** Creates or updates the canvas a note describes; resolves to the canvas file. */
		const applyNoteFile = async (note: TFile, leaf: WorkspaceLeaf | null = null): Promise<TFile | null> => {
			const split = await loadNote(note);
			if (split.dataError) new Notice(t("canvasMarkdown.dataBroken"), 10_000);
			if (!countItems(split.items, "node") && !split.data) {
				new Notice(t("canvasMarkdown.noItems"));
				return null;
			}
			// The canvas the data block names; without a name, the canvas next to the note.
			const named = split.data?.canvas ? normalizePath(split.data.canvas) : null;
			const target = split.data ? app.vault.getAbstractFileByPath(named ?? siblingPath(note, "canvas")) : null;

			if (target instanceof TFile && split.data) {
				// Update through the live canvas (one undo step); it is opened first because its
				// text direction decides which way re-arranged maps grow.
				let live = openCanvasFor(target);
				if (!live) {
					await (leaf ?? app.workspace.getLeaf(false)).openFile(target);
					live = await waitForCanvas(target);
				}
				if (live?.readonly) {
					new Notice(t("canvasMarkdown.readonly"));
					return null;
				}
				const original = live ? null : await app.vault.read(target);
				const base = live ? live.getData() : original!.trim() ? (JSON.parse(original!) as CanvasFileData) : {};
				const result = await applyNote(split.items, split.data, base, getElk(), applyOptions(live, note.path));
				if (live) {
					const layouts = rootMapLayouts(result.data);
					const ok = mutate(ctx, live, () => {
						keepPages(() => live.importData({ nodes: result.data.nodes ?? [], edges: result.data.edges ?? [] }, true));
						const order = childOrderOf(result.data);
						ctx.data.root(live).set({ mapLayouts: Object.keys(layouts).length ? layouts : undefined, childOrder: Object.keys(order).length ? (order as Record<string, string[]>) : undefined });
					});
					if (!ok) return null;
				} else {
					let changed = false;
					await app.vault.process(target, (current) => {
						if (current !== original) {
							changed = true;
							return current;
						}
						return JSON.stringify(result.data, null, "\t");
					});
					if (changed) {
						new Notice(t("canvasMarkdown.changedMeanwhile"));
						return null;
					}
				}
				// Write the ids of new cards back, so the same lines aren't added again next time.
				await syncNote(note, target, live ? live.getData() : result.data);
				new Notice(t("canvasMarkdown.updated", { added: result.added, removed: result.removed, updated: result.updated }));
				ctx.events.emit("canvas-updated-from-note", target, note, result.added, result.removed, result.updated);
				return target;
			}

			// No canvas yet (or a plain outline note): build a new one.
			// A deleted canvas comes back where it was; a plain outline gets a new canvas beside the note.
			const path = availablePath(app, named ?? siblingPath(note, "canvas"));
			if (path.includes("/")) {
				const folder = path.slice(0, path.lastIndexOf("/"));
				if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
			}
			// Open the empty canvas first: its text direction (per canvas or global) decides
			// which way the maps grow.
			const file = await app.vault.create(path, JSON.stringify({ ...(split.data?.root ?? {}), nodes: [], edges: [] }, null, "\t"));
			await (leaf ?? app.workspace.getLeaf(false)).openFile(file);
			const live = await waitForCanvas(file);
			const result = await applyNote(split.items, split.data, null, getElk(), applyOptions(live, note.path));
			if (live && !live.readonly) {
				const layouts = rootMapLayouts(result.data);
				mutate(ctx, live, () => {
					keepPages(() => live.importData({ nodes: result.data.nodes ?? [], edges: result.data.edges ?? [] }, true));
					if (Object.keys(layouts).length) ctx.data.root(live).set({ mapLayouts: layouts });
					const order = childOrderOf(result.data);
					if (Object.keys(order).length) ctx.data.root(live).set({ childOrder: order as Record<string, string[]> });
				});
				live.zoomToFit();
			} else await app.vault.modify(file, JSON.stringify(result.data, null, "\t"));
			// A note that already mirrored a canvas follows the new one; a plain outline note is left as it is.
			if (split.data) await syncNote(note, file, live ? live.getData() : result.data);
			new Notice(t("canvasMarkdown.created", { name: file.basename, count: result.data.nodes?.length ?? 0 }));
			ctx.events.emit("canvas-updated-from-note", file, note, result.added, 0, 0);
			return file;
		};

		/**
		 * The note text for a canvas. A clean note's data goes to its separate file; a note that
		 * keeps its data inside loses any separate file it had.
		 */
		const noteText = async (data: CanvasFileData, canvasFile: TFile, notePath: string, frontmatter: string, paged: boolean): Promise<string> => {
			const opts = { canvasPath: canvasFile.path, rtl: rtlOf(openCanvasFor(canvasFile)), freeLabel: t("canvasMarkdown.freeNodes"), indent: indent(), frontmatter, paged, plain: ctx.settings.plainFirst, autoHeaders: autoHeaders() };
			if (ctx.settings.storage === "file") {
				const clean = exportClean(data, { ...opts, notePath });
				await store.save(notePath, clean.data);
				return clean.md;
			}
			await store.remove(notePath);
			return exportNote(data, opts);
		};

		/** A note's outline and canvas data: from the note itself, else from its separate file. */
		const loadNote = async (note: TFile): Promise<SplitNote> => {
			const split = splitNote(await readNote(note), ctx.settings.plainFirst);
			if (split.data || split.dataError) return split;
			const data = await store.load(note.path);
			if (!data) return split;
			// Read the way it was written (its data says), then, as a clean note has no ids, find
			// each line's card from the outline last written.
			const items = parseOutline(split.outline, readOptions(data));
			matchOutline(items, data.outline ?? []);
			return { ...split, items, data };
		};

		/** Rewrites a linked note from its canvas (new cards known, fresh layout data); front matter stays. */
		const syncNote = async (note: TFile, canvasFile: TFile, data: CanvasFileData) => {
			const previous = await readNote(note);
			// The note keeps the form it has: with pages, or one long note.
			const before = (await loadNote(note)).data;
			const paged = before ? !!before.paged : ctx.settings.pages === "paged";
			const md = await noteText(data, canvasFile, note.path, stripFrontmatter(previous).frontmatter, paged);
			if (md !== previous) await app.vault.modify(note, md);
		};

		// Notes with pages: one page at a time, with the pages bar and index.
		// Header cards: real headings in the note.
		enableHeaderCards(ctx);
		const loadNoteData = async (file: TFile, text: string) => splitNote(text).data ?? (await store.load(file.path));
		// Packed plain notes: each first-level line on its own line in reading view.
		enablePackedReading(app, ctx, loadNoteData);
		const paged = new PagedNotes(app, ctx, {
			loadData: loadNoteData,
			initialPage: (path) => viewMemory.page(path),
			pageShown: (path, page) => viewMemory.setPage(path, page),
		});
		paged.enable();

		// Separate data files follow their notes and canvases.
		ctx.registerEvent(
			app.vault.on("rename", (file, oldPath) => {
				if (!(file instanceof TFile)) return;
				if (file.extension === "md") void store.noteRenamed(oldPath, file.path).catch(fail);
				else if (file.extension === "canvas") void store.canvasRenamed(oldPath, file.path).catch(fail);
			}),
		);
		ctx.registerEvent(
			app.vault.on("delete", (file) => {
				if (file instanceof TFile && file.extension === "md") void store.remove(file.path).catch(fail);
			}),
		);

		/** The canvas of a file once its view has loaded (null after 3 s). */
		const waitForCanvas = async (file: TFile): Promise<CanvasLike | null> => {
			for (let i = 0; i < 60; i++) {
				const canvas = openCanvasFor(file);
				if (canvas) {
					// Let modules (direction, layers…) set the canvas up.
					await new Promise((r) => window.setTimeout(r, 100));
					return canvas;
				}
				await new Promise((r) => window.setTimeout(r, 50));
			}
			return null;
		};

		const run = <T>(job: Promise<T>) => job.catch(fail);
		const openIn = (leaf: WorkspaceLeaf | null, file: TFile | null | void) => {
			if (file) void (leaf ?? app.workspace.getLeaf(false)).openFile(file);
		};

		/** The note mirroring a canvas: the one its separate data names, else the sibling note if it is linked to it. */
		const noteOf = async (canvasFile: TFile): Promise<TFile | null> => {
			const clean = await store.noteFor(canvasFile.path);
			const cleanFile = clean ? app.vault.getAbstractFileByPath(clean) : null;
			if (cleanFile instanceof TFile) return cleanFile;
			const note = app.vault.getAbstractFileByPath(siblingPath(canvasFile, "md"));
			if (note instanceof TFile && splitNote(await readNote(note)).data?.canvas === canvasFile.path) return note;
			const other = app.vault.getMarkdownFiles().find((f) => f.basename.startsWith(`${canvasFile.basename} (`) && f.parent === canvasFile.parent);
			if (other && splitNote(await readNote(other)).data?.canvas === canvasFile.path) return other;
			return null;
		};

		const activeNote = (): TFile | null => {
			const view = app.workspace.getActiveViewOfType(MarkdownView);
			return view?.file ?? null;
		};

		/** A tab already showing `file`, if any. */
		const leafShowing = (file: TFile): WorkspaceLeaf | null =>
			app.workspace.getLeavesOfType(file.extension === "canvas" ? "canvas" : "markdown").find((l) => (l.view as { file?: TFile | null }).file === file) ?? null;

		/**
		 * Canvas → its note, in the same tab. When the note is already open elsewhere, that tab is
		 * shown instead; a tutorial's practice board keeps its tab (the coach lives there) and the
		 * note opens beside it.
		 */
		const switchFromCanvas = async (leaf: WorkspaceLeaf, canvas: CanvasLike) => {
			const file = canvas.view.file;
			if (!file) return;
			// The page shown on the board is the page the note opens on.
			const page = pagesHost.api?.current(canvas) ?? "";
			const note = await exportCanvas(file);
			if (!note) return;
			const open = leafShowing(note);
			if (open) app.workspace.setActiveLeaf(open, { focus: true });
			else {
				const target = canvas.data[TUTORIAL_KEY] ? app.workspace.getLeaf("split", "vertical") : leaf;
				await target.openFile(note, { active: true });
			}
			await paged.refresh(note);
			if (paged.pageOf(note.path) !== undefined) paged.show(note.path, page);
		};

		/** Note → its canvas (created or updated), in the same tab unless it is open elsewhere. */
		const switchFromNote = async (leaf: WorkspaceLeaf, note: TFile) => {
			// The page the note shows is the page the board opens on.
			const page = paged.pageOf(note.path);
			const file = await applyNoteFile(note, leaf);
			if (!file) return;
			const open = leafShowing(file);
			if (open) app.workspace.setActiveLeaf(open, { focus: true });
			else await leaf.openFile(file, { active: true });
			const canvas = typeof page === "string" ? openCanvasFor(file) : null;
			if (canvas && pagesHost.api && pagesHost.api.current(canvas) !== page) pagesHost.api.show(canvas, page!);
		};

		// Switch button in the header of canvases and (by default) notes.
		const buttons = new Map<ItemView, HTMLElement>();
		const refreshButtons = () => {
			const mode = ctx.settings.button;
			for (const [view, el] of buttons)
				if (!view.containerEl.isConnected || mode === "off" || (mode === "canvas" && view.getViewType() !== "canvas")) {
					el.remove();
					buttons.delete(view);
				}
			if (mode === "off") return;
			const leaves = [...app.workspace.getLeavesOfType("canvas"), ...(mode === "all" ? app.workspace.getLeavesOfType("markdown") : [])];
			for (const leaf of leaves) {
				const view = leaf.view as ItemView;
				if (buttons.has(view) || typeof view.addAction !== "function") continue;
				const isCanvas = view.getViewType() === "canvas";
				if (!isCanvas && !(view instanceof MarkdownView)) continue;
				const el = view.addAction("arrow-left-right", t("canvasMarkdown.cmd.toggle"), () => {
					if (isCanvas) {
						const canvas = (view as CanvasViewLike).canvas;
						if (canvas) void run(switchFromCanvas(leaf, canvas));
					} else if (view instanceof MarkdownView && view.file) void run(switchFromNote(leaf, view.file));
				});
				el.addClass(SWITCH_BUTTON_CLASS);
				buttons.set(view, el);
			}
		};
		app.workspace.onLayoutReady(refreshButtons);
		ctx.registerEvent(app.workspace.on("layout-change", refreshButtons));
		ctx.registerEvent(app.workspace.on("active-leaf-change", refreshButtons));
		ctx.onSettingsChange((next, prev) => next.button !== prev.button && refreshButtons());
		switchButtonHost.api = {
			inNotes: () => ctx.settings.button === "all",
			setInNotes: (on) => ctx.updateSettings({ button: on ? "all" : ctx.settings.button === "off" ? "off" : "canvas" }),
		};
		ctx.register(() => (switchButtonHost.api = null));
		ctx.register(() => {
			for (const el of buttons.values()) el.remove();
			buttons.clear();
		});

		// ---- Commands and menus ----------------------------------------------------------

		const canvasCommand = (id: string, name: I18nKey, icon: string, fn: (c: CanvasLike) => void, write = false) =>
			ctx.addCommand({
				id,
				name: t(name),
				icon,
				checkCallback: (checking) => {
					const canvas = ctx.activeCanvas();
					if (!canvas || (write && canvas.readonly)) return false;
					if (!checking) fn(canvas);
					return true;
				},
			});
		canvasCommand("copy-outline", "canvasMarkdown.cmd.copy", "list-tree", copyOutline);
		canvasCommand("paste-outline", "canvasMarkdown.cmd.paste", "clipboard-paste", (c) => void pasteOutline(c), true);
		canvasCommand("insert-note", "canvasMarkdown.cmd.insertNote", "file-input", (c) => new NotePicker(app, t, (f) => insertNote(c, f)).open(), true);
		canvasCommand("export-note", "canvasMarkdown.cmd.export", "file-output", (c) => {
			if (c.view.file) void run(exportCanvas(c.view.file));
		});
		// The whole canvas as one long note, pages one after the other, whatever the setting.
		canvasCommand("export-note-flat", "canvasMarkdown.cmd.exportFlat", "file-text", (c) => {
			const file = c.view.file;
			if (file) void run(exportCanvas(file, true).then((note) => openIn(null, note)));
		});
		canvasCommand("export-note-paged", "canvasMarkdown.cmd.exportPaged", "book-open", (c) => {
			const file = c.view.file;
			if (file) void run(exportCanvas(file, false).then((note) => openIn(null, note)));
		});
		canvasCommand(
			"update-from-note",
			"canvasMarkdown.cmd.updateCanvas",
			"refresh-cw",
			(c) => {
				const file = c.view.file;
				if (!file) return;
				void run(
					noteOf(file).then((note) => {
						if (!note) new Notice(t("canvasMarkdown.noteMissing"));
						else return applyNoteFile(note);
					}),
				);
			},
			true,
		);
		// The automatic header rule, from the command palette (a tablet has no settings at hand).
		ctx.addCommand({
			id: "auto-headers",
			name: t("canvasMarkdown.autoHeaders.pick"),
			icon: "heading",
			callback: () => {
				const now = ctx.settings.autoHeaders;
				const choices = (["off", "children", "depth"] as const).map((id) => ({ id, label: t(`canvasMarkdown.autoHeaders.${id}`), icon: id === "off" ? "pilcrow" : id === "children" ? "list-tree" : "layers", active: now === id }));
				new ChoiceModal(app, t("canvasMarkdown.autoHeaders.name"), choices, (id) => void ctx.updateSettings({ autoHeaders: id === "children" || id === "depth" ? id : "off" })).open();
			},
		});
		ctx.addCommand({
			id: "note-to-canvas",
			name: t("canvasMarkdown.cmd.fromNote"),
			icon: "git-fork",
			checkCallback: (checking) => {
				const note = activeNote();
				if (!note) return false;
				if (!checking) void run(applyNoteFile(note));
				return true;
			},
		});
		ctx.addCommand({
			id: "toggle-view",
			name: t("canvasMarkdown.cmd.toggle"),
			icon: "arrow-left-right",
			checkCallback: (checking) => {
				const canvas = ctx.activeCanvas();
				const note = canvas ? null : activeNote();
				if (!canvas?.view.file && !note) return false;
				if (checking) return true;
				const leaf = app.workspace.getMostRecentLeaf() ?? app.workspace.getLeaf(false);
				if (canvas) void run(switchFromCanvas(leaf, canvas));
				else if (note) void run(switchFromNote(leaf, note));
				return true;
			},
		});

		const copyItem = (canvas: CanvasLike) => (item: MenuItem) => item.setSection("action").setTitle(t("canvasMarkdown.cmd.copy")).setIcon("list-tree").onClick(() => copyOutline(canvas));
		ctx.onSelectionMenu((menu, canvas) => menu.addItem(copyItem(canvas)));
		ctx.onNodeMenu((menu, node) => {
			const canvas = node.canvas;
			if (nodeType(node) !== "group") menu.addItem(copyItem(canvas));
			// Convert a note card (or a text card holding an outline) into a mind map beside it,
			// in a layout picked from a list.
			const file = node.file;
			const noteCard = nodeType(node) === "file" && file instanceof TFile && file.extension === "md";
			const outlineCard = nodeType(node) === "text" && isOutline(node.text ?? "", 1);
			if ((noteCard || outlineCard) && !canvas.readonly) {
				const at = rtlOf(canvas) ? { x: node.x - 120, y: node.y, end: true } : { x: node.x + node.width + 120, y: node.y };
				menu.addItem((item) =>
					item
						.setSection("action")
						.setTitle(t("canvasMarkdown.menu.convertHere"))
						.setIcon("git-fork")
						.onClick(() =>
							new LayoutPicker(app, t, ctx.settings.layout, (layout) => {
								if (noteCard) insertNote(canvas, file, at, layout);
								else void insertOutline(canvas, node.text ?? "", canvas.view.file?.path ?? "", at, { layout });
							}).open(),
						),
				);
			}
		});
		ctx.registerEvent(
			app.workspace.on("file-menu", (menu, file, source, leaf) => {
				if (!(file instanceof TFile)) return;
				// The ⋮ menu of a note: the switch button belongs to canvases, so notes can go without it.
				if (source === "more-options" && leaf?.view instanceof MarkdownView) {
					const only = ctx.settings.button === "canvas";
					menu.addItem((item) =>
						item
							.setSection("view")
							.setTitle(t("canvasMarkdown.button.only"))
							.setIcon("arrow-left-right")
							.setChecked(only)
							.onClick(() => void ctx.updateSettings({ button: only ? "all" : "canvas" })),
					);
				}
				if (file.extension === "md")
					menu.addItem((item) => item.setTitle(t("canvasMarkdown.cmd.fromNote")).setIcon("git-fork").onClick(() => void run(applyNoteFile(file).then((f) => openIn(null, f)))));
				else if (file.extension === "canvas") {
					menu.addItem((item) => item.setTitle(t("canvasMarkdown.cmd.export")).setIcon("file-output").onClick(() => void run(exportCanvas(file).then((f) => openIn(null, f)))));
					menu.addItem((item) => item.setTitle(t("canvasMarkdown.cmd.exportFlat")).setIcon("file-text").onClick(() => void run(exportCanvas(file, true).then((f) => openIn(null, f)))));
				}
			}),
		);
	},

	renderSettings(el, ctx: ModuleContext<CanvasMarkdownSettings>) {
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.indent.name"))
			.setDesc(ctx.t("canvasMarkdown.indent.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ tab: ctx.t("canvasMarkdown.indent.tab"), "4": ctx.t("canvasMarkdown.indent.4"), "2": ctx.t("canvasMarkdown.indent.2") })
					.setValue(ctx.settings.indent)
					.onChange((v) => ctx.updateSettings({ indent: v as CanvasMarkdownSettings["indent"] })),
			);
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.layout.name"))
			.setDesc(ctx.t("canvasMarkdown.layout.desc"))
			.addDropdown((d) => {
				for (const l of NEW_MAP_LAYOUTS) d.addOption(l, ctx.t(`autoLayout.direction.${l}` as I18nKey));
				d.setValue(ctx.settings.layout).onChange((v) => ctx.updateSettings({ layout: v as MapLayout }));
			});
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.paste.name"))
			.setDesc(ctx.t("canvasMarkdown.paste.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.pasteOutlines).onChange((v) => ctx.updateSettings({ pasteOutlines: v })));
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.button.name"))
			.setDesc(ctx.t("canvasMarkdown.button.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ all: ctx.t("canvasMarkdown.button.all"), canvas: ctx.t("canvasMarkdown.button.canvas"), off: ctx.t("canvasMarkdown.button.off") })
					.setValue(ctx.settings.button)
					.onChange((v) => ctx.updateSettings({ button: v as CanvasMarkdownSettings["button"] })),
			);
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.pages.name"))
			.setDesc(ctx.t("canvasMarkdown.pages.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ paged: ctx.t("canvasMarkdown.pages.paged"), flat: ctx.t("canvasMarkdown.pages.flat") })
					.setValue(ctx.settings.pages)
					.onChange((v) => ctx.updateSettings({ pages: v as CanvasMarkdownSettings["pages"] })),
			);
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.plainFirst.name"))
			.setDesc(ctx.t("canvasMarkdown.plainFirst.desc"))
			.addToggle((tg) => tg.setValue(ctx.settings.plainFirst).onChange((v) => ctx.updateSettings({ plainFirst: v })));
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.autoHeaders.name"))
			.setDesc(ctx.t("canvasMarkdown.autoHeaders.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ off: ctx.t("canvasMarkdown.autoHeaders.off"), children: ctx.t("canvasMarkdown.autoHeaders.children"), depth: ctx.t("canvasMarkdown.autoHeaders.depth") })
					.setValue(ctx.settings.autoHeaders)
					.onChange((v) => ctx.updateSettings({ autoHeaders: v === "children" || v === "depth" ? v : "off" })),
			);
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.autoHeaderChildren.name"))
			.setDesc(ctx.t("canvasMarkdown.autoHeaderChildren.desc"))
			.addSlider((sl) => sl.setLimits(1, 20, 1).setValue(ctx.settings.autoHeaderChildren).onChange((v) => ctx.updateSettings({ autoHeaderChildren: v })));
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.autoHeaderDepth.name"))
			.setDesc(ctx.t("canvasMarkdown.autoHeaderDepth.desc"))
			.addSlider((sl) => sl.setLimits(1, 6, 1).setValue(ctx.settings.autoHeaderDepth).onChange((v) => ctx.updateSettings({ autoHeaderDepth: v })));
		new Setting(el)
			.setName(ctx.t("canvasMarkdown.storage.name"))
			.setDesc(ctx.t("canvasMarkdown.storage.desc"))
			.addDropdown((d) =>
				d
					.addOptions({ file: ctx.t("canvasMarkdown.storage.file"), note: ctx.t("canvasMarkdown.storage.note") })
					.setValue(ctx.settings.storage)
					.onChange((v) => ctx.updateSettings({ storage: v as CanvasMarkdownSettings["storage"] })),
			);
	},
});
