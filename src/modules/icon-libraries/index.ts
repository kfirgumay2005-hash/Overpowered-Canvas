import { Notice, setIcon, setTooltip, ToggleComponent } from "obsidian";
import { defineModule } from "../../core/module";
import { logError } from "../../core/log";
import type { CanvasLike, CanvasNodeLike, Point } from "../../internals/types";
import { closePicker, showPopover } from "../../ui/picker";
import { canvasCommand, isImageCard, mutate, randomId, sideButton } from "../shared";
import { iconLibrariesHost } from "./api";
import { iconName, type LibraryIcon } from "./excalidraw";
import { LibraryStore, type Library } from "./store";

const CONTROL = "opc-icon-libraries-control";
/** How far a press moves before it is a drag. */
const DRAG_PX = 6;
/** A finger or pen held this long on an icon renames it, like a right click. */
const HOLD_MS = 550;
/** Tiny icons (a check mark) start at a size one can grab. */
const MIN_SIDE = 40;
/** Pictures are drawn a few at a time, so a large library opens at once. */
const BATCH_MS = 12;
/** Where Excalidraw's users share their libraries. */
const LIBRARIES_URL = "https://libraries.excalidraw.com/";

interface IconLibrariesSettings {
	/** White behind every library icon on the boards. */
	white: boolean;
	/** The user's own names for icons, by the icon's key. */
	names: Record<string, string>;
	/** Write those names into the library files too, for Excalidraw. */
	inFiles: boolean;
	/** The names the files had before ours were written there ("": none), by the icon's key. */
	originals: Record<string, string>;
}

const texts = (raw: unknown, empty: boolean): Record<string, string> =>
	typeof raw === "object" && raw !== null ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string" && (empty || !!e[1]))) : {};

/** Excalidraw libraries: import them from the side bar, drag their icons onto the board. */
export const iconLibrariesModule = defineModule<IconLibrariesSettings>({
	id: "icon-libraries",
	name: "iconLibraries.name",
	description: "iconLibraries.desc",
	group: "drawing",
	defaultEnabled: true,
	defaultSettings: { white: false, names: {}, inFiles: false, originals: {} },
	sanitizeSettings: (raw) => {
		const s = (raw ?? {}) as Partial<IconLibrariesSettings>;
		return { white: s.white === true, names: texts(s.names, false), inFiles: s.inFiles === true, originals: texts(s.originals, true) };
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
			const k = Math.max(1, MIN_SIDE / Math.max(width, height));
			return { width: Math.round(width * k), height: Math.round(height * k) };
		};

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
		const whiten = (node: CanvasNodeLike) => node.nodeEl.toggleClass("opc-icon-white", ctx.settings.white);

		const place = async (canvas: CanvasLike, library: Library, name: string, icon: LibraryIcon, at: Point) => {
			try {
				const file = await store.fileOf(library, name, icon);
				const { width, height } = sizeOf(icon);
				const id = randomId();
				mutate(ctx, canvas, () => canvas.importData({ nodes: [{ id, type: "file", file: file.path, x: Math.round(at.x - width / 2), y: Math.round(at.y - height / 2), width, height, "x-opc": { sticker: true } }], edges: [] }, false));
				const node = canvas.nodes.get(id);
				if (!node) return;
				canvas.selectOnly(node);
				ctx.events.emit("icon-added", canvas, node);
			} catch (error) {
				logError("[overpowered-canvas] placing an icon failed", error);
				new Notice(t("iconLibraries.placeFailed"));
			}
		};

		const importFiles = async (files: readonly File[]) => {
			for (const f of files) {
				try {
					const added = await store.import(f.name, await f.text());
					if (!added) {
						new Notice(t("iconLibraries.notLibrary", { file: f.name }), 8000);
						continue;
					}
					new Notice(t(added.known ? "iconLibraries.known" : "iconLibraries.imported", { name: added.file.basename, count: added.icons }));
					ctx.events.emit("icon-library-imported", added.file.path, added.icons);
				} catch (error) {
					logError("[overpowered-canvas] importing a library failed", error);
					new Notice(t("iconLibraries.importFailed", { file: f.name }), 8000);
				}
			}
			await writeNames();
			await refresh?.();
		};
		const choose = () => {
			// No file type filter: tablets grey out files of types they don't know.
			const input = createEl("input", { type: "file", attr: { multiple: "" } });
			input.addEventListener("change", () => void importFiles([...(input.files ?? [])]));
			input.click();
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
						ghost.toggleClass("is-white", ctx.settings.white);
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
			panelBoard = canvas;
			showPopover(
				anchor,
				(el) => {
					el.addClass("opc-icons");
					const search = el.createDiv({ cls: "search-input-container opc-icons-search" }).createEl("input", { type: "search", attr: { placeholder: t("iconLibraries.search"), "aria-label": t("iconLibraries.search"), spellcheck: "false" } });
					const top = el.createDiv({ cls: "opc-icons-top" });
					const add = top.createEl("button", { cls: "opc-icons-import" });
					setIcon(add.createSpan(), "import");
					add.createSpan({ text: t("iconLibraries.import") });
					add.addEventListener("click", choose);
					const get = top.createEl("a", { cls: "opc-icons-get", href: LIBRARIES_URL, attr: { target: "_blank", rel: "noopener" } });
					setIcon(get.createSpan(), "download");
					get.createSpan({ text: t("iconLibraries.get") });
					const white = el.createEl("label", { cls: "opc-icons-switch opc-icons-white" });
					white.createSpan({ text: t("iconLibraries.white") });
					new ToggleComponent(white).setValue(ctx.settings.white).onChange((on) => void ctx.updateSettings({ white: on }));
					const inFiles = el.createEl("label", { cls: "opc-icons-switch opc-icons-in-files" });
					inFiles.createSpan({ text: t("iconLibraries.inFiles") });
					setTooltip(inFiles, t("iconLibraries.inFiles.desc"));
					new ToggleComponent(inFiles).setValue(ctx.settings.inFiles).onChange((on) => void ctx.updateSettings({ inFiles: on }).then(writeNames));
					const list = el.createDiv({ cls: "opc-icons-list" });
					let turn = 0;

					/** A line under the list to give an icon another name; emptied, the icon gets its first name back. */
					let stopNaming = () => {};
					const rename = (icon: LibraryIcon, original: string) => {
						stopNaming();
						const row = el.createDiv({ cls: "opc-icons-rename" });
						row.createEl("img", { attr: { src: dataUrl(store.picture(icon).svg), alt: "" } });
						const input = row.createEl("input", { type: "text", value: named(icon, original), attr: { placeholder: original, "aria-label": t("iconLibraries.rename"), maxlength: "80", dir: "auto", spellcheck: "false" } });
						const ok = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("iconLibraries.renameSave") } });
						setIcon(ok, "check");
						const save = () => {
							const name = iconName(input.value);
							const names = { ...ctx.settings.names };
							if (name && name !== original) names[store.key(icon)] = name;
							else delete names[store.key(icon)];
							stopNaming();
							void ctx.updateSettings({ names }).then(writeNames).then(draw);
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

					const draw = async () => {
						const mine = ++turn;
						const libraries = await store.list();
						if (mine !== turn || !el.isConnected) return;
						const scroll = list.scrollTop;
						list.empty();
						search.parentElement!.toggle(libraries.length > 0);
						if (!libraries.length) {
							list.createDiv({ cls: "opc-icons-none", text: t("iconLibraries.none") });
							return;
						}
						const query = search.value.trim().toLocaleLowerCase();
						const later: (() => void)[] = [];
						let shown = 0;
						for (const library of libraries) {
							const wholeLibrary = library.name.toLocaleLowerCase().includes(query);
							const icons = library.icons.map((icon, i) => {
								const original = (ctx.settings.originals[store.key(icon)] ?? icon.name) || `${library.name} ${i + 1}`;
								return { icon, original, name: named(icon, original) };
							}).filter((x) => wholeLibrary || x.name.toLocaleLowerCase().includes(query));
							if (query && !icons.length) continue;
							shown++;
							const section = list.createDiv({ cls: "opc-icons-library", attr: { "data-library": library.file.basename } });
							const head = section.createDiv({ cls: "opc-icons-head" });
							const open = !!query || !folded.has(library.file.path);
							const title = head.createEl("button", { cls: "opc-icons-title", attr: { "aria-expanded": String(open) } });
							setIcon(title.createSpan(), open ? "chevron-down" : "chevron-right");
							title.createSpan({ cls: "opc-icons-name", text: library.name, attr: { dir: "auto" } });
							title.createSpan({ cls: "opc-icons-count", text: String(library.icons.length) });
							title.addEventListener("click", () => {
								if (!folded.delete(library.file.path)) folded.add(library.file.path);
								void draw();
							});
							if (library.own) {
								const remove = head.createEl("button", { cls: "clickable-icon", attr: { "aria-label": t("iconLibraries.remove") } });
								setIcon(remove, "trash-2");
								setTooltip(remove, t("iconLibraries.remove"));
								let sure = false;
								remove.addEventListener("click", () => {
									if (sure) return void store.remove(library).then(draw);
									sure = true;
									remove.addClass("is-sure");
									remove.setText(t("iconLibraries.removeSure"));
								});
							}
							if (!open) continue;
							const grid = section.createDiv({ cls: "opc-icons-grid" });
							for (const { icon, name, original } of icons) {
								const b = grid.createEl("button", { cls: "opc-icons-item clickable-icon", attr: { "aria-label": name } });
								press(canvas, el, b, library, name, icon, () => rename(icon, original));
								later.push(() => b.createEl("img", { attr: { src: dataUrl(store.picture(icon).svg), alt: name, draggable: "false" } }));
							}
						}
						if (!shown) list.createDiv({ cls: "opc-icons-none", text: t("iconLibraries.noMatch") });
						list.scrollTop = scroll;
						const paint = () => {
							const until = performance.now() + BATCH_MS;
							while (later.length && performance.now() < until) later.shift()!();
							if (later.length && mine === turn && el.isConnected) window.setTimeout(paint);
						};
						paint();
					};
					search.addEventListener("input", () => void draw());
					refresh = draw;
					void draw();
				},
				() => (refresh = null),
			);
		};

		canvasCommand(ctx, { id: "open", name: t("iconLibraries.name"), icon: "library", writable: true }, (canvas) => panel(canvas, canvas.canvasControlsEl.querySelector<HTMLElement>(`.${CONTROL} .canvas-control-item`) ?? canvas.canvasControlsEl));
		ctx.addCommand({ id: "import", name: t("iconLibraries.importCommand"), icon: "import", callback: choose });
		// Another tab in front (by keyboard, say): the panel's board is gone from view.
		ctx.registerEvent(app.workspace.on("active-leaf-change", () => void (refresh && !panelBoard?.wrapperEl.isShown() && closePicker())));
		iconLibrariesHost.api = {
			practice: async (name, text) => {
				const added = await store.import(name, text);
				await refresh?.();
				return async () => {
					// One the user has of their own stays.
					if (added && !added.known) await store.removeAll(added.file);
				};
			},
		};
		ctx.register(() => (iconLibrariesHost.api = null));
		ctx.onSettingsChange((next, prev) => {
			if (next.white === prev.white) return;
			for (const node of icons) {
				if (node.canvas.nodes.get(node.id) === node) whiten(node);
				else icons.delete(node);
			}
		});
		ctx.decorateNodes({
			apply: (node) => {
				if (isImageCard(node) && store.isIcon(node.filePath ?? "")) {
					icons.add(node);
					whiten(node);
				} else if (icons.delete(node)) node.nodeEl.removeClass("opc-icon-white");
			},
			clear: (node) => {
				icons.delete(node);
				node.nodeEl.removeClass("opc-icon-white");
			},
		});
		ctx.onCanvas((canvas) => sideButton(canvas, CONTROL, "library", t("iconLibraries.name"), (el) => panel(canvas, el)));
	},
});

const dataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
