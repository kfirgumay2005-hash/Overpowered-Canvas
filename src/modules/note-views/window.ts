/** The box in the note: the board behind a shield, its buttons, the grips, and writing changes into the link. */
import { EditorView } from "@codemirror/view";
import { Component, Notice, setIcon, setTooltip, TFile } from "obsidian";
import { logError } from "../../core/log";
import type { ModuleContext } from "../../core/module";
import type { EmbedContext } from "../../internals/app";
import type { CanvasLike } from "../../internals/types";
import { pagesHost } from "../pages/api";
import { capturePointer, isOffBoard, openCanvas } from "../shared";
import { openLive, type LiveBoard } from "./live";
import { fitRegion, MIN_HEIGHT, MIN_WIDTH, parseSize, pickLink, resizeRegion, rewriteLink, sizeOf, zoomRegion, type EmbedLink, type Region, type ViewSize, type ViewSpec } from "./logic";

/** Where a rendered embed came from in the note (reading view), filled by the post processor. */
export interface Section {
	el: HTMLElement;
	info: () => { lineStart: number; lineEnd: number } | null;
}

/** Boards are opened a little before they scroll into view and closed when far away. */
const NEAR = "600px";
/** A changed link makes the editor draw the embed again: the new box takes the old one's board over. */
const PARK_MS = 2000;
const MAX_HEIGHT = 3000;
const FIT_PADDING = 20;
const parked = new Map<string, { live: LiveBoard; timer: number }>();

export function endParked(): void {
	for (const { live, timer } of parked.values()) {
		window.clearTimeout(timer);
		live.end();
	}
	parked.clear();
}

export class NoteView extends Component {
	readonly containerEl: HTMLElement;
	private readonly box: HTMLElement;
	private readonly stage: HTMLElement;
	private readonly shield: HTMLElement;
	private live: LiveBoard | null = null;
	private opening = false;
	private near = false;
	private size: ViewSize | null = null;
	/** What is shown right now (in the box's proportions); the link keeps it. */
	private region: Region | null;
	private adjusting = false;
	private changed = false;
	private stopAdjusting: (() => void) | null = null;

	constructor(
		private readonly ctx: ModuleContext<object>,
		private readonly embed: EmbedContext,
		private readonly file: TFile,
		private readonly spec: ViewSpec,
		private readonly sections: WeakMap<HTMLElement, Section>,
		/** Boards shown in notes, for the module's hooks. */
		private readonly guests: WeakSet<CanvasLike>,
	) {
		super();
		this.region = spec.region;
		this.containerEl = embed.containerEl;
		this.containerEl.addClass("opc-note-view");
		this.box = this.containerEl.createDiv({ cls: "opc-note-view-box" });
		this.stage = this.box.createDiv({ cls: "opc-note-view-stage" });
		this.shield = this.box.createDiv({ cls: "opc-note-view-shield" });
	}

	/** The core calls this once the embed is in place. */
	loadFile(): void {
		this.box.setAttr("aria-label", this.file.basename);
		this.size = parseSize(this.containerEl.getAttribute("width")) ?? null;
		const height = Number(this.containerEl.getAttribute("height"));
		if (this.size && height > 0) this.size.height = height;
		this.applySize();
		this.wire();
		const seen = new IntersectionObserver((entries) => {
			this.near = entries[entries.length - 1]!.isIntersecting;
			if (this.near) void this.open();
			else this.close();
		}, { rootMargin: NEAR });
		seen.observe(this.box);
		const sized = new ResizeObserver(() => this.frame());
		sized.observe(this.box);
		this.register(() => {
			seen.disconnect();
			sized.disconnect();
		});
	}

	override onunload(): void {
		this.near = false;
		this.stopAdjusting?.();
		this.close();
	}

	// ---------- the board ----------

	private get key(): string {
		return `${this.embed.sourcePath}\n${this.file.path}`;
	}

	private async open(): Promise<void> {
		if (this.live || this.opening) return;
		// In the editor the size is not on the element: it is read from the text.
		if (!this.size) {
			const link = this.editorLink()?.link;
			this.size = link ? sizeOf(link) : null;
			if (this.size) this.applySize();
		}
		const editable = this.editable();
		this.box.toggleClass("is-editable", editable);
		// A board whose card shows a board, and so on: one level is drawn.
		if (this.containerEl.parentElement?.closest(".opc-note-view")) return this.say("nested");
		const waiting = parked.get(this.key);
		if (waiting) {
			parked.delete(this.key);
			window.clearTimeout(waiting.timer);
			this.live = waiting.live;
			this.stage.appendChild(waiting.live.el);
		} else {
			this.opening = true;
			try {
				this.live = await openLive(this.ctx, this.file, this.stage);
			} catch (error) {
				logError("[overpowered-canvas] board in a note failed", error);
			} finally {
				this.opening = false;
			}
			if (!this.live) return this.say("failed");
			if (!this.near) return this.close();
		}
		const { live } = this;
		this.guests.add(live.canvas);
		live.reframe = () => this.frame();
		pagesHost.api?.fix(live.canvas, this.spec.page);
		this.box.addClass("is-open");
		this.frame();
	}

	private close(): void {
		const { live } = this;
		if (!live) return;
		this.live = null;
		this.box.removeClass("is-open");
		live.reframe = () => {};
		const old = parked.get(this.key);
		if (old) {
			window.clearTimeout(old.timer);
			old.live.end();
		}
		const timer = window.setTimeout(() => {
			if (parked.get(this.key)?.live === live) parked.delete(this.key);
			live.end();
		}, PARK_MS);
		parked.set(this.key, { live, timer });
	}

	private say(what: "nested" | "failed"): void {
		this.stage.empty();
		this.stage.addClass("has-message");
		this.stage.createDiv({ cls: "opc-note-view-message", text: what === "nested" ? this.file.basename : this.ctx.t("noteViews.failed") });
	}

	private wholeBoard(): Region {
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const n of this.live?.canvas.nodes.values() ?? []) {
			if (isOffBoard(n)) continue;
			minX = Math.min(minX, n.x);
			minY = Math.min(minY, n.y);
			maxX = Math.max(maxX, n.x + n.width);
			maxY = Math.max(maxY, n.y + n.height);
		}
		if (minX > maxX) return { x: -400, y: -250, width: 800, height: 500 };
		return { x: minX - FIT_PADDING, y: minY - FIT_PADDING, width: maxX - minX + 2 * FIT_PADDING, height: maxY - minY + 2 * FIT_PADDING };
	}

	private boxSize(): { width: number; height: number } {
		return { width: this.stage.clientWidth, height: this.stage.clientHeight };
	}

	/** What the box shows now, in its own proportions. */
	private shown(): Region {
		return fitRegion(this.region ?? this.wholeBoard(), this.boxSize());
	}

	/** Puts the board's viewport on the part to show. */
	private frame(): void {
		const canvas = this.live?.canvas;
		const box = this.boxSize();
		if (!canvas || !box.width || !box.height) return;
		const r = this.shown();
		canvas.onResize?.();
		canvas.setViewport(r.x + r.width / 2, r.y + r.height / 2, Math.log2(box.width / r.width));
		canvas.markViewportChanged();
	}

	private applySize(): void {
		const { size, region } = this;
		const ratio = size?.height ? size.width / size.height : region ? Math.min(4, Math.max(0.5, region.width / region.height)) : 16 / 9;
		this.box.style.width = size ? `${size.width}px` : "100%";
		this.box.style.aspectRatio = String(ratio);
	}

	// ---------- reading ----------

	private wire(): void {
		const { ctx, box, shield } = this;
		const { t } = ctx;
		// The editor would take a press as a click on the link's text.
		for (const type of ["mousedown", "click", "dblclick", "touchstart"] as const) box.addEventListener(type, (e) => e.stopPropagation(), type === "touchstart" ? { passive: true } : undefined);
		const bar = box.createDiv({ cls: "opc-note-view-bar" });
		const tool = (cls: string, icon: string, label: string, run: () => void) => {
			const b = bar.createEl("button", { cls: `clickable-icon ${cls}`, attr: { "aria-label": label } });
			setIcon(b, icon);
			setTooltip(b, label);
			b.addEventListener("click", run);
			return b;
		};
		const move = tool("opc-note-view-move", "move", t("noteViews.adjust"), () => (this.adjusting ? this.stopAdjusting?.() : this.adjust(move)));
		const zoom = (f: number) => {
			this.region = zoomRegion(this.shown(), f, { x: 0.5, y: 0.5 });
			this.changed = true;
			this.frame();
		};
		tool("opc-note-view-zoom", "zoom-in", t("noteViews.zoomIn"), () => zoom(1.25));
		tool("opc-note-view-zoom", "zoom-out", t("noteViews.zoomOut"), () => zoom(0.8));
		tool("opc-note-view-zoom", "maximize", t("noteViews.fit"), () => {
			this.region = null;
			this.changed = true;
			this.frame();
		});
		tool("opc-note-view-open", "external-link", t("noteViews.open"), () => void this.goToBoard());
		shield.addEventListener("click", (evt) => !this.adjusting && this.followLink(evt));
		shield.addEventListener("dblclick", () => !this.adjusting && void this.goToBoard());
		for (const side of ["end", "bottom", "corner"] as const) this.grip(side);
	}

	/** Links on the cards work, though the shield covers them. */
	private followLink(evt: MouseEvent): void {
		const a = this.box.doc
			.elementsFromPoint(evt.clientX, evt.clientY)
			.find((el) => this.stage.contains(el) && el.closest("a"))
			?.closest("a");
		if (!a) return;
		const target = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
		if (a.hasClass("internal-link")) void this.ctx.app.workspace.openLinkText(target, this.file.path, evt.ctrlKey || evt.metaKey);
		else if (/^(https?|mailto|obsidian):/i.test(target)) window.open(target);
	}

	private async goToBoard(): Promise<void> {
		const region = this.region ? this.shown() : null;
		const canvas = await openCanvas(this.ctx, this.file, true);
		if (!canvas) return;
		// After the board was put where it was last seen.
		window.setTimeout(() => {
			const { page } = this.spec;
			const pages = pagesHost.api;
			if (pages && pages.current(canvas) !== page) pages.show(canvas, page);
			if (region) canvas.zoomToBbox({ minX: region.x, minY: region.y, maxX: region.x + region.width, maxY: region.y + region.height });
			else canvas.zoomToFit();
		}, 200);
	}

	// ---------- choosing the part shown ----------

	private adjust(button: HTMLElement): void {
		const { box, shield } = this;
		const doc = box.doc;
		this.adjusting = true;
		box.addClass("is-adjusting");
		button.addClass("is-active");
		const points = new Map<number, { x: number; y: number }>();
		const share = (x: number, y: number) => {
			const r = shield.getBoundingClientRect();
			return { x: (x - r.left) / r.width, y: (y - r.top) / r.height };
		};
		const show = (region: Region) => {
			this.region = region;
			this.changed = true;
			this.frame();
		};
		const down = (e: PointerEvent) => {
			if (e.button !== 0) return;
			capturePointer(shield, e.pointerId);
			// A finger that never let go is not a second finger.
			if (e.isPrimary) points.clear();
			points.set(e.pointerId, { x: e.clientX, y: e.clientY });
		};
		const moving = (e: PointerEvent) => {
			const was = points.get(e.pointerId);
			if (!was) return;
			const now = { x: e.clientX, y: e.clientY };
			const other = [...points].find(([id]) => id !== e.pointerId)?.[1];
			const r = this.shown();
			if (other) {
				const before = Math.hypot(was.x - other.x, was.y - other.y);
				if (before > 0) show(zoomRegion(r, Math.hypot(now.x - other.x, now.y - other.y) / before, share(other.x, other.y)));
			} else {
				const a = share(was.x, was.y);
				const b = share(now.x, now.y);
				show({ ...r, x: r.x - (b.x - a.x) * r.width, y: r.y - (b.y - a.y) * r.height });
			}
			points.set(e.pointerId, now);
		};
		const up = (e: PointerEvent) => points.delete(e.pointerId);
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			e.stopPropagation();
			show(zoomRegion(this.shown(), Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.01 : 0.003)), share(e.clientX, e.clientY)));
		};
		const outside = (e: PointerEvent) => !box.contains(e.target as Node) && this.stopAdjusting?.();
		const key = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			this.stopAdjusting?.();
		};
		shield.addEventListener("pointerdown", down);
		shield.addEventListener("pointermove", moving);
		shield.addEventListener("pointerup", up);
		shield.addEventListener("pointercancel", up);
		shield.addEventListener("wheel", wheel, { passive: false });
		doc.addEventListener("pointerdown", outside, true);
		doc.addEventListener("keydown", key, true);
		this.stopAdjusting = () => {
			this.stopAdjusting = null;
			this.adjusting = false;
			box.removeClass("is-adjusting");
			button.removeClass("is-active");
			shield.removeEventListener("pointerdown", down);
			shield.removeEventListener("pointermove", moving);
			shield.removeEventListener("pointerup", up);
			shield.removeEventListener("pointercancel", up);
			shield.removeEventListener("wheel", wheel);
			doc.removeEventListener("pointerdown", outside, true);
			doc.removeEventListener("keydown", key, true);
			if (this.changed) this.save();
		};
	}

	// ---------- the size ----------

	private grip(side: "end" | "bottom" | "corner"): void {
		const { box } = this;
		const el = box.createDiv({ cls: `opc-note-view-grip mod-${side}`, attr: { "aria-label": this.ctx.t("noteViews.resize") } });
		el.addEventListener("pointerdown", (down) => {
			if (down.button !== 0) return;
			down.preventDefault();
			down.stopPropagation();
			capturePointer(el, down.pointerId);
			const from = this.boxSize();
			const region = this.live ? this.shown() : this.region;
			const whole = !this.region;
			const rtl = getComputedStyle(box).direction === "rtl";
			const most = Math.max(MIN_WIDTH, this.containerEl.parentElement?.clientWidth ?? from.width);
			let to = from;
			box.addClass("is-resizing");
			const move = (e: PointerEvent) => {
				if (e.pointerId !== down.pointerId) return;
				const dx = (e.clientX - down.clientX) * (rtl ? -1 : 1);
				to = {
					width: side === "bottom" ? from.width : Math.round(Math.min(most, Math.max(MIN_WIDTH, from.width + dx))),
					height: side === "end" ? from.height : Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, from.height + e.clientY - down.clientY))),
				};
				this.size = to;
				if (region && !whole) this.region = resizeRegion(region, from, to, rtl);
				this.applySize();
				this.frame();
			};
			const end = () => {
				el.removeEventListener("pointermove", move);
				for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) el.removeEventListener(type, end);
				box.removeClass("is-resizing");
				if (to !== from && (to.width !== from.width || to.height !== from.height)) this.save();
			};
			el.addEventListener("pointermove", move);
			for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) el.addEventListener(type, end);
		});
	}

	// ---------- keeping it in the note ----------

	/** A card of a canvas and a printed page show a view, but there is no note text to keep changes in. */
	private editable(): boolean {
		const source = this.ctx.app.vault.getAbstractFileByPath(this.embed.sourcePath);
		return source instanceof TFile && source.extension === "md" && !this.containerEl.closest(".canvas-node, .print, .hover-popover");
	}

	/** Which of the same embeds inside `root` this is. */
	private nth(root: Element): number {
		const src = this.containerEl.getAttribute("src");
		return Math.max(0, [...root.querySelectorAll(".internal-embed")].filter((e) => e.getAttribute("src") === src).indexOf(this.containerEl));
	}

	/** This embed's link in the editor it is shown in. */
	private editorLink(): { view: EditorView; link: EmbedLink } | null {
		// Inside another embedded note, the editor around it holds another text.
		if (this.containerEl.parentElement?.closest(".markdown-embed")) return null;
		const dom = this.containerEl.closest<HTMLElement>(".cm-editor");
		const view = dom && EditorView.findFromDOM(dom);
		if (!view) return null;
		try {
			const at = view.posAtDOM(this.containerEl);
			const root = this.containerEl.closest(".cm-embed-block, .cm-line");
			const link = pickLink(view.state.doc.toString(), this.embed.linktext, { at, start: view.state.doc.lineAt(at).from, nth: root ? this.nth(root) : 0 });
			return link && { view, link };
		} catch {
			return null;
		}
	}

	private save(): void {
		this.changed = false;
		const spec: ViewSpec = { region: this.region ? this.shown() : null, page: this.spec.page };
		const done = () => this.ctx.events.emit("note-view-changed", this.file, this.embed.sourcePath);
		const failed = () => void new Notice(this.ctx.t("noteViews.notSaved"));
		const found = this.editorLink();
		if (found) {
			const { view, link } = found;
			view.dispatch({ changes: { from: link.from, to: link.to, insert: rewriteLink(link, spec, this.size) } });
			return done();
		}
		const { vault } = this.ctx.app;
		const note = vault.getAbstractFileByPath(this.embed.sourcePath);
		const section = this.sections.get(this.containerEl);
		const lines = section?.info();
		if (!(note instanceof TFile) || !section || !lines) return failed();
		const nth = this.nth(section.el);
		let ok = false;
		void vault
			.process(note, (text) => {
				const starts = [0];
				for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
				const link = pickLink(text, this.embed.linktext, { start: starts[lines.lineStart] ?? Infinity, end: starts[lines.lineEnd + 1], nth });
				ok = !!link;
				return link ? text.slice(0, link.from) + rewriteLink(link, spec, this.size) + text.slice(link.to) : text;
			})
			.then(() => (ok ? done() : failed()), failed);
	}
}
