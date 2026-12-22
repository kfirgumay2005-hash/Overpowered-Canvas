import { Notice, Platform, setIcon, setTooltip, ToggleComponent, type TFile } from "obsidian";
import { defineModule } from "../../core/module";
import type { SymbolInfo } from "../../data/schema";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike, Point } from "../../internals/types";
import { closePicker, showPopover } from "../../ui/picker";
import { makeResizable, type PanelSize } from "../../ui/resizable";
import { canvasCommand, isImageCard, mutate, randomId, sideButton } from "../shared";
import { saveFile } from "../../ui/save-file";
import { circuitsHost } from "../circuits/api";
import { iconLibrariesHost } from "./api";
import { BUNDLE_EXTENSION, readBundle, writeBundle, type Bundle } from "./bundle";
import { Drawings } from "./drawing";
import { iconName, type LibraryIcon } from "./excalidraw";
import { PcLibrariesModal } from "./kicad-pc-modal";
import { BASIC_LIBRARIES, downloadLibrary, pcLibraries, readPcLibrary } from "./kicad-sources";
import { drawSymbol, type Drawn, type KicadSymbol } from "./kicad";
import { readDocs, type SymbolDocs } from "./kicad-legacy";
import { LIBRARY_EXTENSION, LibraryStore, SYMBOLS_EXTENSION, type Library } from "./store";

const CONTROL = "opc-icon-libraries-control";
/** How far a press moves before it is a drag. */
const DRAG_PX = 6;
/** The least the panel can be made. */
const MIN_PANEL: PanelSize = { width: 260, height: 280 };
/** A finger or pen held this long on an icon renames it, like a right click. */
const HOLD_MS = 550;
/** Tiny icons (a check mark) start at a size one can grab. */
const MIN_SIDE = 40;
/** Symbols are placed with their pins on this grid. */
const PIN_GRID = 20;
/** Where Excalidraw's users share their libraries. */
const LIBRARIES_URL = "https://libraries.excalidraw.com/";
/** KiCad's own libraries, one download each. */
const SYMBOLS_URL = "https://kicad.github.io/symbols/";

/** How many icons used last are listed in each tab, and how many are remembered in all. */
const RECENT = 12;
const RECENT_KEPT = 60;

/** What can be imported; .lib is KiCad's format up to version 5. */
const IMPORTS = [LIBRARY_EXTENSION, SYMBOLS_EXTENSION, "lib", "dcm", BUNDLE_EXTENSION];

/** The layer with the resize handles and the four circles arrows are pulled from, shared by all cards. */
interface InteractionLayer {
	target: CanvasNodeLike | null;
	interactionEl: HTMLElement;
	setTarget(target: CanvasNodeLike | null): void;
}
const layerOf = (canvas: CanvasLike) => canvas.nodeInteractionLayer as InteractionLayer | undefined;

/** The panel's tabs. */
type Kind = "excalidraw" | "kicad";
const kindOf = (file: TFile): Kind => (file.extension === SYMBOLS_EXTENSION ? "kicad" : "excalidraw");
/** What a library's name is kept under: one of ours stays the same when the plugin's folder moves. */
const titleKey = (library: Pick<Library, "file" | "own">) => (library.own ? library.file.name : library.file.path);

interface IconLibrariesSettings {
	/** The tab that was open last. */
	tab: Kind;
	/** The size the user gave the panel. */
	size: PanelSize | null;
	/** The user's own names for libraries, by file. The files keep theirs: cards point to them. */
	titles: Record<string, string>;
	/** White behind every Excalidraw icon on the boards. */
	white: boolean;
	/** No arrow circles around KiCad symbols: their pins are what connects. */
	noArrows: boolean;
	/** Pins with nothing connected stand out on the boards. */
	openPins: boolean;
	/** Icons marked with a star, and the ones placed last (newest first), by key. */
	favorites: string[];
	recent: string[];
	/** The user's own names for icons, by the icon's key. */
	names: Record<string, string>;
	/** Write those names into the library files too, for Excalidraw. */
	inFiles: boolean;
	/** The names the files had before ours were written there ("": none), by the icon's key. */
	originals: Record<string, string>;
}

const texts = (raw: unknown, empty: boolean): Record<string, string> =>
	typeof raw === "object" && raw !== null ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string" && (empty || !!e[1]))) : {};

const keys = (raw: unknown): string[] => (Array.isArray(raw) ? [...new Set(raw.filter((k): k is string => typeof k === "string" && !!k))] : []);

const infoOf = (lib: string, symbol: KicadSymbol, drawn: Drawn, more: Partial<SymbolInfo>): SymbolInfo => ({
	w: drawn.width,
	h: drawn.height,
	pins: drawn.pins,
	lib,
	name: symbol.name,
	...(symbol.unit ? { unit: symbol.unit } : {}),
	...(symbol.pins.some((p) => p.nc) ? { nc: symbol.pins.filter((p) => p.nc).map((p) => p.id) } : {}),
	...more,
});

/** Excalidraw and KiCad libraries: import them from the side bar, drag their icons onto the board. */
export const iconLibrariesModule = defineModule<IconLibrariesSettings>({
	id: "icon-libraries",
	name: "iconLibraries.name",
	description: "iconLibraries.desc",
	group: "drawing",
	defaultEnabled: true,
	defaultSettings: { tab: "excalidraw", size: null, titles: {}, white: false, noArrows: true, openPins: true, favorites: [], recent: [], names: {}, inFiles: false, originals: {} },
	sanitizeSettings: (raw) => {
		const s = (raw ?? {}) as Partial<IconLibrariesSettings>;
		const side = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e5;
		const size = s.size && side(s.size.width) && side(s.size.height) ? { width: s.size.width, height: s.size.height } : null;
		return { tab: s.tab === "kicad" ? "kicad" : "excalidraw", size, titles: texts(s.titles, false), white: s.white === true, noArrows: s.noArrows !== false, openPins: s.openPins !== false, favorites: keys(s.favorites), recent: keys(s.recent).slice(0, RECENT_KEPT), names: texts(s.names, false), inFiles: s.inFiles === true, originals: texts(s.originals, true) };
	},
	dependsOn: ["stickers"],

	enable(ctx) {
		const { app, t } = ctx;
		const store = new LibraryStore(app, () => ctx.filesFolder());
		/** The open panel's redraw. */
		let refresh: (() => Promise<void>) | null = null;
		let panelBoard: CanvasLike | null = null;

		const sizeOf = (icon: LibraryIcon) => {
			const { width, height } = store.picture(icon);
			if (icon.symbol) return { width, height };
			const k = Math.max(1, MIN_SIDE / Math.max(width, height));
			return { width: Math.round(width * k), height: Math.round(height * k) };
		};

		const titleOf = (library: Library) => ctx.settings.titles[titleKey(library)] || library.name;
		const named = (icon: LibraryIcon, original: string) => ctx.settings.names[store.key(icon)] || original;

		/** Brings the library files in line with the names given here; one run after the other. */
		let writing = Promise.resolve();
		const writeNames = () =>
			(writing = writing.then(async () => {
				if (!ctx.settings.inFiles) return;
				const { names, originals } = ctx.settings;
				// An icon whose name was cleared gets back what the file had.
				const { before, failed } = await store.writeNames(new Map([...Object.entries(originals), ...Object.entries(names)]));
				if (failed) new Notice(t("iconLibraries.namesFailed"));
				const next: Record<string, string> = {};
				for (const key of Object.keys(names)) {
					const original = originals[key] ?? before.get(key);
					if (original !== undefined) next[key] = original;
				}
				// Not written back yet: kept for the next time.
				if (failed) Object.assign(next, originals);
				await ctx.updateSettings({ originals: next });
			}));

		/** Library icons on the boards shown now, also in views inside notes. */
		const icons = new Set<CanvasNodeLike>();
		const drawings = new Drawings(app);
		const whiten = (node: CanvasNodeLike) => node.nodeEl.toggleClass("opc-icon-white", ctx.settings.white && !ctx.data.node(node).get().symbol);

		/** "R" → "R3" on a board that has R1 and R2; a power symbol is called what it is. */
		const labelFor = (canvas: CanvasLike, symbol: KicadSymbol): string => {
			if (symbol.power || !symbol.ref) return symbol.name;
			let last = 0;
			for (const n of canvas.nodes.values()) {
				const label = ctx.data.node(n).get().symbol?.label;
				if (label?.startsWith(symbol.ref)) last = Math.max(last, Number(/^\d+/.exec(label.slice(symbol.ref.length))?.[0] ?? 0));
			}
			return `${symbol.ref}${last + 1}`;
		};

		const place = async (canvas: CanvasLike, library: Library, name: string, icon: LibraryIcon, at: Point) => {
			try {
				const picture = store.picture(icon);
				const file = await store.fileOf(library, name, picture.svg);
				const { width, height } = sizeOf(icon);
				const id = randomId();
				let x = Math.round(at.x - width / 2);
				let y = Math.round(at.y - height / 2);
				let symbol: SymbolInfo | undefined;
				if (icon.symbol) {
					const drawn = picture as Drawn;
					symbol = infoOf(library.file.basename, icon.symbol, drawn, { label: labelFor(canvas, icon.symbol) });
					x = Math.round((x + drawn.origin[0]) / PIN_GRID) * PIN_GRID - drawn.origin[0];
					y = Math.round((y + drawn.origin[1]) / PIN_GRID) * PIN_GRID - drawn.origin[1];
				}
				mutate(ctx, canvas, () => canvas.importData({ nodes: [{ id, type: "file", file: file.path, x, y, width, height, "x-opc": { sticker: true, ...(symbol ? { symbol } : {}) } }], edges: [] }, false));
				const node = canvas.nodes.get(id);
				if (!node) return;
				canvas.selectOnly(node);
				ctx.events.emit("icon-added", canvas, node);
				// Listed the next time the panel is drawn: now the icons would move away under the pointer.
				const key = store.key(icon);
				await ctx.updateSettings({ recent: [key, ...ctx.settings.recent.filter((k) => k !== key)].slice(0, RECENT_KEPT) });
			} catch (error) {
				logError("[overpowered-canvas] placing an icon failed", error);
				new Notice(t("iconLibraries.placeFailed"));
			}
		};

		/** Every library of a file made with Export. What the user has already named here keeps its name. */
		const importBundle = async (bundle: Bundle) => {
			let count = 0;
			let known = 0;
			const failed: string[] = [];
			const titles: Record<string, string> = {};
			for (const { file, title, text } of bundle.libraries) {
				try {
					// Also one that Excalidraw keeps elsewhere in the vault.
					if (await store.has(text)) {
						known++;
						continue;
					}
					const added = await store.import(file, text);
					if (!added) {
						failed.push(file);
						continue;
					}
					count++;
					if (title) titles[added.file.name] = title;
				} catch (error) {
					logError("[overpowered-canvas] importing a library failed", error);
					failed.push(file);
				}
			}
			await ctx.updateSettings({ titles: { ...titles, ...ctx.settings.titles }, names: { ...bundle.names, ...ctx.settings.names } });
			new Notice(t("iconLibraries.bundleImported", { count, known }), 8000);
			for (const file of failed) new Notice(t("iconLibraries.importFailed", { file }), 8000);
		};

		const exportAll = async () => {
			try {
				const libraries = (await store.list()).filter((l) => l.icons.length);
				if (!libraries.length) return void new Notice(t("iconLibraries.nothingToExport"));
				const text = writeBundle({
					names: ctx.settings.names,
					libraries: await Promise.all(
						libraries.map(async (l) => {
							const title = ctx.settings.titles[titleKey(l)];
							return { file: l.file.name, ...(title ? { title } : {}), text: await app.vault.cachedRead(l.file) };
						}),
					),
				});
				const path = await saveFile(app, null, `${t("iconLibraries.exportName")}.${BUNDLE_EXTENSION}`, text);
				if (path) new Notice(t("iconLibraries.exported", { count: libraries.length, path }), 8000);
			} catch (error) {
				logError("[overpowered-canvas] exporting the libraries failed", error);
				new Notice(t("iconLibraries.exportFailed"));
			}
		};

		/** Something with a name and a text: a file the user chose, one of KiCad's, or a download. */
		const importFiles = async (files: readonly { name: string; text(): Promise<string> }[]) => {
			/** Descriptions come in files of their own: added once the libraries are in. */
			const docs: { name: string; docs: Map<string, SymbolDocs> }[] = [];
			const base = (name: string) => name.replace(/\.[^.]*$/, "").toLowerCase();
			const imported = new Map<string, string>();
			for (const f of files) {
				try {
					const text = await f.text();
					const about = readDocs(text);
					if (about) {
						docs.push({ name: f.name, docs: about });
						continue;
					}
					const bundle = readBundle(text);
					if (bundle) {
						await importBundle(bundle);
						continue;
					}
					const added = await store.import(f.name, text);
					if (!added) {
						new Notice(t("iconLibraries.notLibrary", { file: f.name }), 8000);
						continue;
					}
					new Notice(t(added.known ? "iconLibraries.known" : "iconLibraries.imported", { name: ctx.settings.titles[added.file.name] || added.file.basename, count: added.icons }));
					imported.set(base(f.name), added.file.name);
					// The panel shows what was just added.
					await ctx.updateSettings({ tab: kindOf(added.file) });
					ctx.events.emit("icon-library-imported", added.file.path, added.icons);
				} catch (error) {
					logError("[overpowered-canvas] importing a library failed", error);
					new Notice(t("iconLibraries.importFailed", { file: f.name }), 8000);
				}
			}
			for (const { name, docs: about } of docs) {
				try {
					const library = imported.get(base(name));
					const done = await store.describe(library ?? name, about);
					if (!done) new Notice(t("iconLibraries.onlyDocs", { file: name }), 8000);
					else if (!library) new Notice(t("iconLibraries.described", { file: name }));
				} catch (error) {
					logError("[overpowered-canvas] adding descriptions failed", error);
					new Notice(t("iconLibraries.importFailed", { file: name }), 8000);
				}
			}
			await writeNames();
			await refresh?.();
		};
		const choose = () => {
			// Only library files are listed. Not on tablets: they know none of these types and would grey out all files.
			const input = createEl("input", { type: "file", attr: { multiple: "", ...(Platform.isMobile ? {} : { accept: IMPORTS.map((x) => `.${x}`).join(",") }) } });
			input.addEventListener("change", () => void importFiles([...(input.files ?? [])]));
			input.click();
		};

		/** The libraries KiCad has on this computer: the user picks, there are hundreds. */
		const fromPc = async () => {
			const found = await pcLibraries();
			if (!found.length) return void new Notice(t("iconLibraries.fromPc.none"), 10000);
			const here = new Set((await store.list()).filter((l) => l.own && kindOf(l.file) === "kicad").map((l) => l.file.basename));
			if (found.every((l) => here.has(l.name))) return void new Notice(t("iconLibraries.fromPc.known"));
			new PcLibrariesModal(app, t, found, here, (chosen) => void importFiles(chosen.map((l) => ({ name: `${l.name}.${SYMBOLS_EXTENSION}`, text: () => readPcLibrary(l) })))).open();
		};
		/** A few of KiCad's libraries to start with, for those who don't have KiCad. */
		let downloading = false;
		const download = async () => {
			if (downloading) return;
			downloading = true;
			const notice = new Notice(t("iconLibraries.basics.loading"), 0);
			try {
				const here = new Set((await store.list()).filter((l) => l.own && kindOf(l.file) === "kicad").map((l) => l.file.basename));
				const wanted = BASIC_LIBRARIES.filter((name) => !here.has(name));
				if (!wanted.length) return void new Notice(t("iconLibraries.basics.known"));
				const got = await Promise.allSettled(wanted.map(async (name) => ({ name, text: await downloadLibrary(name) })));
				await importFiles(got.flatMap((r) => (r.status === "fulfilled" ? [{ name: `${r.value.name}.${SYMBOLS_EXTENSION}`, text: () => Promise.resolve(r.value.text) }] : [])));
				const failed = wanted.filter((_, i) => got[i]?.status === "rejected");
				if (failed.length) new Notice(t("iconLibraries.basics.failed", { names: failed.join(", ") }), 10000);
			} finally {
				downloading = false;
				notice.hide();
			}
		};

		/** A press on an icon: let go in place it goes to the middle of the view, dragged it goes where it is dropped. */
		const press = (canvas: CanvasLike, popover: HTMLElement, el: HTMLElement, library: Library, name: string, icon: LibraryIcon, rename: () => void) => {
			let held = false;
			el.addEventListener("click", () => {
				// The click that ends a long press; the keyboard of a tablet only opens from here.
				if (held) rename();
				else void place(canvas, library, name, icon, canvas.posCenter());
				held = false;
			});
			el.addEventListener("contextmenu", (evt) => {
				evt.preventDefault();
				rename();
			});
			el.addEventListener("pointerdown", (down) => {
				held = false;
				if (down.button !== 0) return;
				const doc = el.doc;
				const win = doc.win;
				let ghost: HTMLElement | null = null;
				let left = false;
				const hold =
					down.pointerType === "mouse"
						? 0
						: win.setTimeout(() => {
								held = true;
								stop();
								rename();
							}, HOLD_MS);
				const stop = () => {
					win.clearTimeout(hold);
					win.removeEventListener("pointermove", move, true);
					win.removeEventListener("pointerup", end, true);
					win.removeEventListener("pointercancel", end, true);
					win.removeEventListener("keydown", end, true);
				};
				const move = (e: PointerEvent) => {
					if (e.pointerId !== down.pointerId) return;
					if (!ghost) {
						if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < DRAG_PX) return;
						win.clearTimeout(hold);
						const { width, height } = sizeOf(icon);
						ghost = doc.body.createDiv({ cls: "opc-icon-ghost" });
						ghost.toggleClass("is-white", ctx.settings.white && !icon.symbol);
						ghost.createEl("img", { attr: { src: dataUrl(store.picture(icon).svg), alt: "" } });
						ghost.style.width = `${width * canvas.scale}px`;
						ghost.style.height = `${height * canvas.scale}px`;
						popover.addClass("is-dragging");
					}
					ghost.style.left = `${e.clientX}px`;
					ghost.style.top = `${e.clientY}px`;
					const r = popover.getBoundingClientRect();
					left ||= e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
				};
				const end = (e: PointerEvent | KeyboardEvent) => {
					if ("pointerId" in e ? e.pointerId !== down.pointerId : e.key !== "Escape") return;
					stop();
					if (!ghost) return;
					ghost.remove();
					if (e.type === "keydown") {
						e.preventDefault();
						e.stopPropagation();
					} else {
						// The click that follows a drag is not a press on the icon.
						const swallow = (c: Event) => c.stopImmediatePropagation();
						win.addEventListener("click", swallow, { capture: true, once: true });
						win.setTimeout(() => win.removeEventListener("click", swallow, true));
					}
					// What is under the pointer, behind the panel. (Letting presses through any earlier would make the
					// browser start dragging the file or link that happens to be under the panel.)
					popover.addClass("is-dropping");
					const over = "clientX" in e ? doc.elementFromPoint(e.clientX, e.clientY) : null;
					popover.removeClasses(["is-dragging", "is-dropping"]);
					if (e.type === "pointerup" && left && over && canvas.wrapperEl.contains(over)) void place(canvas, library, name, icon, canvas.posFromEvt(e as PointerEvent));
				};
				win.addEventListener("pointermove", move, true);
				win.addEventListener("pointerup", end, true);
				win.addEventListener("pointercancel", end, true);
				win.addEventListener("keydown", end, true);
			});
		};

		const panel = (canvas: CanvasLike, anchor: HTMLElement) => {
			if (canvas.readonly) return void new Notice(t("iconLibraries.readOnly"));
			const folded = new Set<string>();
			let stopPainting = () => {};
			panelBoard = canvas;
			showPopover(
				anchor,
				(el) => {
					el.addClass("opc-icons");
					const { size } = ctx.settings;
					if (size) el.setCssStyles({ width: `${size.width}px`, height: `${size.height}px` });
					makeResizable(el, anchor, MIN_PANEL, (next) => void ctx.updateSettings({ size: next }));
					const tabs = el.createDiv({ cls: "opc-icons-tabs", attr: { role: "tablist" } });
					const tab = (kind: Kind, icon: string, name: string) => {
						const b = tabs.createEl("button", { cls: "opc-icons-tab", attr: { role: "tab", "data-tab": kind } });
						setIcon(b.createSpan(), icon);
						b.createSpan({ text: name });
						const count = b.createSpan({ cls: "opc-icons-count" });
						b.addEventListener("click", () => {
							if (ctx.settings.tab === kind) return;
							stopNaming();
							list.scrollTop = 0;
							void ctx.updateSettings({ tab: kind }).then(draw);
						});
						return { kind, b, count };
					};
					const allTabs = [tab("excalidraw", "pencil-ruler", t("iconLibraries.tab.excalidraw")), tab("kicad", "circuit-board", t("iconLibraries.tab.kicad"))];
					const search = el.createDiv({ cls: "search-input-container opc-icons-search" }).createEl("input", { type: "search", attr: { placeholder: t("iconLibraries.search"), "aria-label": t("iconLibraries.search"), spellcheck: "false" } });
					const about = el.createDiv({ cls: "opc-icons-about", text: t("iconLibraries.aboutKicad") });
					const top = el.createDiv({ cls: "opc-icons-top" });
					const add = top.createEl("button", { cls: "opc-icons-import" });
					setIcon(add.createSpan(), "import");
					add.createSpan({ text: t("iconLibraries.import") });
					add.addEventListener("click", choose);
					const out = top.createEl("button", { cls: "opc-icons-import opc-icons-export" });
					setIcon(out.createSpan(), "file-output");
					out.createSpan({ text: t("iconLibraries.export") });
					setTooltip(out, t("iconLibraries.export.desc"));
					out.addEventListener("click", () => void exportAll());
					const get = top.createEl("a", { cls: "opc-icons-get", href: LIBRARIES_URL, attr: { target: "_blank", rel: "noopener" } });
					setIcon(get.createSpan(), "download");
					get.createSpan({ text: t("iconLibraries.get") });
					const symbols = top.createEl("a", { cls: "opc-icons-get", href: SYMBOLS_URL, attr: { target: "_blank", rel: "noopener" } });
					setIcon(symbols.createSpan(), "circuit-board");
					symbols.createSpan({ text: t("iconLibraries.getSymbols") });
					const button = (cls: string, icon: string, name: string, about: string, run: () => void) => {
						const b = top.createEl("button", { cls: `opc-icons-import ${cls}` });
						setIcon(b.createSpan(), icon);
						b.createSpan({ text: name });
						setTooltip(b, about);
						b.addEventListener("click", run);
						return b;
					};
					const basics = button("opc-icons-basics", "download", t("iconLibraries.basics"), t("iconLibraries.basics.desc"), () => void download());
					const pc = Platform.isDesktopApp ? button("opc-icons-pc", "hard-drive", t("iconLibraries.fromPc"), t("iconLibraries.fromPc.desc"), () => void fromPc()) : null;
					const parts = top.createEl("button", { cls: "opc-icons-import opc-icons-parts" });
					setIcon(parts.createSpan(), "table");
					parts.createSpan({ text: t("circuits.partsShort") });
					setTooltip(parts, t("circuits.parts.desc"));
					parts.addEventListener("click", () => {
						closePicker();
						circuitsHost.api?.listParts(canvas);
					});
					const white = el.createEl("label", { cls: "opc-icons-switch opc-icons-white" });
					white.createSpan({ text: t("iconLibraries.white") });
					new ToggleComponent(white).setValue(ctx.settings.white).onChange((on) => void ctx.updateSettings({ white: on }));
					const noArrows = el.createEl("label", { cls: "opc-icons-switch opc-icons-no-arrows" });
					noArrows.createSpan({ text: t("iconLibraries.noArrows") });
					setTooltip(noArrows, t("iconLibraries.noArrows.desc"));
					new ToggleComponent(noArrows).setValue(ctx.settings.noArrows).onChange((on) => void ctx.updateSettings({ noArrows: on }));
					const openPins = el.createEl("label", { cls: "opc-icons-switch opc-icons-open-pins" });
					openPins.createSpan({ text: t("iconLibraries.openPins") });
					setTooltip(openPins, t("iconLibraries.openPins.desc"));
					new ToggleComponent(openPins).setValue(ctx.settings.openPins).onChange((on) => void ctx.updateSettings({ openPins: on }));
					const inFiles = el.createEl("label", { cls: "opc-icons-switch opc-icons-in-files" });
					inFiles.createSpan({ text: t("iconLibraries.inFiles") });
					setTooltip(inFiles, t("iconLibraries.inFiles.desc"));
					new ToggleComponent(inFiles).setValue(ctx.settings.inFiles).onChange((on) => void ctx.updateSettings({ inFiles: on }).then(writeNames));
					/** Shown in one of the tabs only. Names are written into Excalidraw's files alone. */
					const onlyIn: { el: HTMLElement; kind: Kind }[] = [
						{ el: get, kind: "excalidraw" },
						{ el: symbols, kind: "kicad" },
						{ el: about, kind: "kicad" },
						{ el: basics, kind: "kicad" },
						...(pc ? [{ el: pc, kind: "kicad" as const }] : []),
						{ el: noArrows, kind: "kicad" },
						// These two are about wires.
						...(circuitsHost.api ? [parts, openPins].map((x) => ({ el: x, kind: "kicad" as const })) : []),
						{ el: white, kind: "excalidraw" },
						{ el: inFiles, kind: "excalidraw" },
					];
					if (!circuitsHost.api) for (const x of [parts, openPins]) x.hide();
					const list = el.createDiv({ cls: "opc-icons-list" });
					let turn = 0;
					// Pictures are drawn when they come into view: a library can hold hundreds.
					const later = new Map<Element, () => void>();
					const seen = new IntersectionObserver(
						(entries) => {
							for (const e of entries) {
								if (!e.isIntersecting) continue;
								seen.unobserve(e.target);
								later.get(e.target)?.();
								later.delete(e.target);
							}
						},
						{ root: list, rootMargin: "120px" },
					);
					stopPainting = () => seen.disconnect();

					/** A line under the list to give an icon or a library another name; emptied, it gets its first name back. */
					let stopNaming = () => {};
					const askName = (of: { value: string; original: string; label: string; svg?: string; key?: string }, keep: (name: string) => Promise<void>) => {
						stopNaming();
						const row = el.createDiv({ cls: "opc-icons-rename" });
						if (of.svg) row.createEl("img", { attr: { src: dataUrl(of.svg), alt: "" } });
						const input = row.createEl("input", { type: "text", value: of.value, attr: { placeholder: of.original, "aria-label": of.label, maxlength: "80", dir: "auto", spellcheck: "false" } });
						const { key: icon } = of;
						if (icon) {
							const star = row.createEl("button", { cls: "clickable-icon opc-icons-star" });
							setIcon(star, "star");
							const paint = () => {
								const on = ctx.settings.favorites.includes(icon);
								star.toggleClass("is-on", on);
								star.setAttribute("aria-pressed", String(on));
								setTooltip(star, t(on ? "iconLibraries.unstar" : "iconLibraries.star"));
							};
							paint();
							star.addEventListener("click", () => {
								const { favorites } = ctx.settings;
								void ctx.updateSettings({ favorites: favorites.includes(icon) ? favorites.filter((k) => k !== icon) : [...favorites, icon] }).then(() => {
									paint();
									return draw();
								});
							});
						}
						const ok = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("iconLibraries.renameSave") } });
						setIcon(ok, "check");
						const save = () => {
							const name = iconName(input.value);
							stopNaming();
							void keep(name === of.original ? "" : name).then(draw);
						};
						// Before the panel's own Esc, which would close all of it.
						const win = el.doc.win;
						const onKey = (evt: KeyboardEvent) => {
							if (!row.isConnected) return win.removeEventListener("keydown", onKey, true);
							if (evt.isComposing || (evt.key !== "Escape" && !(evt.key === "Enter" && evt.target === input))) return;
							evt.preventDefault();
							evt.stopPropagation();
							if (evt.key === "Enter") save();
							else stopNaming();
						};
						stopNaming = () => {
							win.removeEventListener("keydown", onKey, true);
							row.remove();
						};
						win.addEventListener("keydown", onKey, true);
						ok.addEventListener("click", save);
						input.focus();
						input.select();
					};
					const rename = (icon: LibraryIcon, original: string) =>
						askName({ value: named(icon, original), original, label: t("iconLibraries.rename"), svg: store.picture(icon).svg, key: store.key(icon) }, async (name) => {
							const names = { ...ctx.settings.names };
							if (name) names[store.key(icon)] = name;
							else delete names[store.key(icon)];
							await ctx.updateSettings({ names });
							await writeNames();
						});
					const setTitle = async (library: Library, name: string) => {
						const titles = { ...ctx.settings.titles };
						if (name) titles[titleKey(library)] = name;
						else delete titles[titleKey(library)];
						await ctx.updateSettings({ titles });
					};

					const draw = async () => {
						const mine = ++turn;
						const all = await store.list();
						if (mine !== turn || !el.isConnected) return;
						const scroll = list.scrollTop;
						const kind = ctx.settings.tab;
						list.empty();
						seen.disconnect();
						later.clear();
						const query = search.value.trim().toLocaleLowerCase();
						const words = query.split(/\s+/);
						/** All words, in the name, the description or the keywords. */
						const fits = (name: string, icon: LibraryIcon) => {
							const text = `${name}\n${icon.about ?? ""}\n${icon.tags ?? ""}`.toLocaleLowerCase();
							return words.every((word) => text.includes(word));
						};
						const found = all.map((library) => {
							const name = titleOf(library);
							const whole = name.toLocaleLowerCase().includes(query);
							const icons = library.icons.map((icon, i) => {
								const original = (ctx.settings.originals[store.key(icon)] ?? icon.name) || `${name} ${i + 1}`;
								return { icon, original, name: named(icon, original) };
							}).filter((x) => whole || fits(x.name, x.icon));
							// What is called so comes before what only mentions it.
							if (query && !whole) icons.sort((a, b) => Number(b.name.toLocaleLowerCase().includes(query)) - Number(a.name.toLocaleLowerCase().includes(query)));
							return { library, name, icons, kind: kindOf(library.file) };
						});
						found.sort((a, b) => Number(b.library.own) - Number(a.library.own) || a.name.localeCompare(b.name, undefined, { numeric: true }));
						for (const x of allTabs) {
							x.b.toggleClass("is-active", x.kind === kind);
							x.b.setAttribute("aria-selected", String(x.kind === kind));
							// While searching: what the other tab has.
							x.count.setText(query ? String(found.reduce((n, f) => n + (f.kind === x.kind ? f.icons.length : 0), 0)) : "");
						}
						for (const x of onlyIn) x.el.toggle(x.kind === kind);
						search.parentElement!.toggle(all.length > 0);
						out.toggle(all.some((l) => l.icons.length > 0));
						const mineHere = found.filter((f) => f.kind === kind);
						if (!mineHere.length) {
							list.createDiv({ cls: "opc-icons-none", text: t(kind === "kicad" ? "iconLibraries.noneSymbols" : "iconLibraries.none") });
							return;
						}
						type Entry = { library: Library; icon: LibraryIcon; name: string; original: string };
						/** A title that folds, with icons under it. */
						const part = (id: string, title: string, count: number, entries: Entry[], attr: Record<string, string>) => {
							const section = list.createDiv({ cls: "opc-icons-library", attr });
							const head = section.createDiv({ cls: "opc-icons-head" });
							const open = !!query || !folded.has(id);
							const fold = head.createEl("button", { cls: "opc-icons-title", attr: { "aria-expanded": String(open) } });
							setIcon(fold.createSpan(), open ? "chevron-down" : "chevron-right");
							fold.createSpan({ cls: "opc-icons-name", text: title, attr: { dir: "auto" } });
							fold.createSpan({ cls: "opc-icons-count", text: String(count) });
							fold.addEventListener("click", () => {
								if (!folded.delete(id)) folded.add(id);
								void draw();
							});
							if (!open) return head;
							const grid = section.createDiv({ cls: "opc-icons-grid" });
							for (const { library, icon, name, original } of entries) {
								const b = grid.createEl("button", { cls: "opc-icons-item clickable-icon", attr: { "aria-label": icon.about ? `${name}: ${icon.about}` : name } });
								press(canvas, el, b, library, name, icon, () => rename(icon, original));
								later.set(b, () => b.createEl("img", { attr: { src: dataUrl(store.picture(icon).svg), alt: name, draggable: "false" } }));
								seen.observe(b);
							}
							return head;
						};
						if (!query) {
							const { favorites, recent } = ctx.settings;
							const wanted = new Set([...favorites, ...recent]);
							const byKey = new Map<string, Entry>();
							if (wanted.size)
								for (const { library, icons } of mineHere)
									for (const x of icons) {
										const key = store.key(x.icon);
										if (wanted.has(key) && !byKey.has(key)) byKey.set(key, { library, ...x });
									}
							const picked = (keys: string[]) => keys.flatMap((key) => byKey.get(key) ?? []);
							const starred = picked(favorites);
							const last = picked(recent).slice(0, RECENT);
							if (starred.length) part(":favorites", t("iconLibraries.favorites"), starred.length, starred, { "data-part": "favorites" });
							if (last.length) part(":recent", t("iconLibraries.recent"), last.length, last, { "data-part": "recent" });
						}
						let shown = 0;
						for (const { library, name: title, icons } of mineHere) {
							if (query && !icons.length) continue;
							shown++;
							const head = part(library.file.path, title, library.icons.length, icons.map((x) => ({ library, ...x })), { "data-library": library.file.basename });
							const pencil = head.createEl("button", { cls: "clickable-icon opc-icons-retitle", attr: { "aria-label": t("iconLibraries.renameLibrary") } });
							setIcon(pencil, "pencil");
							setTooltip(pencil, t("iconLibraries.renameLibrary"));
							pencil.addEventListener("click", () => askName({ value: title, original: library.name, label: t("iconLibraries.renameLibrary") }, (name) => setTitle(library, name)));
							if (library.own) {
								const remove = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("iconLibraries.remove") } });
								setIcon(remove, "trash-2");
								setTooltip(remove, t("iconLibraries.remove"));
								let sure = false;
								remove.addEventListener("click", () => {
									if (sure) return void store.remove(library).then(() => setTitle(library, "")).then(draw);
									sure = true;
									remove.addClass("is-sure");
									remove.setText(t("iconLibraries.removeSure"));
								});
							}
						}
						if (!shown) list.createDiv({ cls: "opc-icons-none", text: t("iconLibraries.noMatch") });
						list.scrollTop = scroll;
					};
					search.addEventListener("input", () => void draw());
					refresh = draw;
					void draw();
				},
				() => {
					refresh = null;
					stopPainting();
				},
			);
		};

		canvasCommand(ctx, { id: "open", name: t("iconLibraries.name"), icon: "library", writable: true }, (canvas) => panel(canvas, canvas.canvasControlsEl.querySelector<HTMLElement>(`.${CONTROL} .canvas-control-item`) ?? canvas.canvasControlsEl));
		ctx.addCommand({ id: "import", name: t("iconLibraries.importCommand"), icon: "import", callback: choose });
		ctx.addCommand({ id: "basics", name: t("iconLibraries.basicsCommand"), icon: "download", callback: () => void download() });
		if (Platform.isDesktopApp) ctx.addCommand({ id: "from-pc", name: t("iconLibraries.fromPc"), icon: "hard-drive", callback: () => void fromPc() });
		ctx.addCommand({ id: "export", name: t("iconLibraries.exportCommand"), icon: "file-output", callback: () => void exportAll() });
		// Another tab in front (by keyboard, say): the panel's board is gone from view.
		ctx.registerEvent(app.workspace.on("active-leaf-change", () => void (refresh && !panelBoard?.wrapperEl.isShown() && closePicker())));
		iconLibrariesHost.api = {
			orient: async (from, { turn, mirror }) => {
				const found = await store.symbol(from.lib, from.name, from.unit);
				if (!found) return null;
				const { library, symbol, title } = found;
				const drawn = drawSymbol(symbol, turn, mirror);
				// "R", "R 90", "R mirrored 90": names for people, told apart by what is drawn.
				const name = [title, mirror ? "mirrored" : "", turn || ""].filter(Boolean).join(" ");
				return {
					file: await store.fileOf(library, name, drawn.svg),
					info: infoOf(from.lib, symbol, drawn, { ...(turn ? { turn } : {}), ...(mirror ? { mirror } : {}), ...(from.label ? { label: from.label } : {}), ...(from.value ? { value: from.value } : {}) }),
					origin: drawn.origin,
					was: drawSymbol(symbol, from.turn, from.mirror).origin,
				};
			},
			joint: () => store.joint(),
			practice: async (name, text) => {
				const hadJoint = store.hasJoint();
				const added = await store.import(name, text);
				if (added) await ctx.updateSettings({ tab: kindOf(added.file) });
				await refresh?.();
				return async () => {
					if (!hadJoint) await store.removeJoint();
					// One the user has of their own stays.
					if (added && !added.known) await store.removeAll(added.file);
				};
			},
		};
		ctx.register(() => (iconLibrariesHost.api = null));
		/** Marks the board and the layer of handles while it is around a symbol; the style sheet does the rest. */
		const markBoard = (canvas: CanvasLike) => {
			canvas.wrapperEl.toggleClass("opc-no-symbol-arrows", ctx.settings.noArrows);
			canvas.wrapperEl.toggleClass("opc-show-open-pins", ctx.settings.openPins);
		};
		const markLayer = (layer: InteractionLayer) => {
			const symbol = layer.target ? ctx.data.node(layer.target).get().symbol : undefined;
			layer.interactionEl.toggleClass("opc-on-symbol", !!symbol);
			layer.interactionEl.toggleClass("opc-on-joint", !!symbol?.joint);
		};
		const patchedLayers = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			markBoard(canvas);
			const layer = layerOf(canvas);
			const proto = layer && (Object.getPrototypeOf(layer) as InteractionLayer);
			if (layer && proto) {
				markLayer(layer);
				if (!patchedLayers.has(proto)) {
					patchedLayers.add(proto);
					ctx.patch("nodeInteractionLayer.setTarget (symbols)", proto, {
						setTarget: (next) =>
							function (this: InteractionLayer, target: CanvasNodeLike | null) {
								next.call(this, target);
								markLayer(this);
							},
					});
				}
			}
			return () => {
				canvas.wrapperEl.removeClasses(["opc-no-symbol-arrows", "opc-show-open-pins"]);
				layer?.interactionEl.removeClasses(["opc-on-symbol", "opc-on-joint"]);
			};
		});
		ctx.onSettingsChange((next, prev) => {
			if (next.noArrows !== prev.noArrows || next.openPins !== prev.openPins) for (const canvas of ctx.canvases()) markBoard(canvas);
			if (next.white === prev.white) return;
			for (const node of icons) {
				if (node.canvas.nodes.get(node.id) === node) whiten(node);
				else icons.delete(node);
			}
		});
		ctx.decorateNodes({
			apply: (node, extra) => {
				if (isImageCard(node) && store.isIcon(node.filePath ?? "")) {
					icons.add(node);
					whiten(node);
					// A crop is a part of the picture, and a dot where wires meet has a look of its own.
					if (extra.crop || extra.symbol?.joint) drawings.hide(node);
					else drawings.show(node);
				} else if (icons.delete(node)) {
					node.nodeEl.removeClass("opc-icon-white");
					drawings.hide(node);
				}
			},
			clear: (node) => {
				icons.delete(node);
				drawings.hide(node);
				node.nodeEl.removeClass("opc-icon-white");
			},
		});
		ctx.onCanvas((canvas) => sideButton(canvas, CONTROL, "library", t("iconLibraries.name"), (el) => panel(canvas, el)));
	},
});

const dataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
