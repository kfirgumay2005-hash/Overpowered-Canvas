import { FuzzySuggestModal, Modal, Notice, Setting, sanitizeHTMLToDom, setIcon, setTooltip, type App, type Command, type Menu } from "obsidian";
import { defineModule, type ModuleContext } from "../../core/module";
import { commandRunner } from "../../internals/app";
import type { CanvasLike, CanvasMenuLike } from "../../internals/types";
import { BARS_TUTORIAL, TUTORIAL_KEY } from "../../tutorials/runner";
import { IconPickerModal } from "../../ui/icon-picker";
import { switchButtonHost } from "../canvas-markdown/api";
import { isImageCard, randomId } from "../shared";
import { isNode } from "../../core/canvas-ui";
import { addSeen, BARS, buttonKeys, buttonLabel, customKey, emptyMenus, hiddenKey, hiddenKeys, isPopupBar, itemTitle, MENU_KEYS, orderOf, popupFor, sanitizeBarSettings, showButton, sortKeys, SWITCH_KEY, TOP_BARS, type Bar, type BarButtonsSettings, type CustomButton, type MenuChoice, type MenuKey, type TopBar } from "./logic";
import { applyTopBars, seenOnTop } from "./top-bar";

type Ctx = ModuleContext<BarButtonsSettings>;

const HIDDEN = "opc-bar-hidden";
const CUSTOM = "opc-bar-custom";
const CUSTOM_GROUP = "opc-bar-custom-group";
/** Module buttons mounted later stay before the added ones (see CanvasUi.mountCardButton). */
const LAST_ORDER = "100000";

interface BarButton {
	el: HTMLElement;
	key: string;
	label: string;
}

/** A row of the list: a button of a bar, or a command added to it. */
interface Row {
	key: string;
	label: string;
	icon: (el: HTMLElement) => void;
	custom?: CustomButton;
}

/**
 * The popup over a selection is built again for every selection, with the buttons that fit it:
 * the buttons each popup (over any selection, over images) has shown are remembered (for this
 * session) so the list can name them all.
 */
const popupSeen = new Map<Bar, Map<string, { label: string; svg: string }>>();
const seenOn = (bar: Bar) => {
	let seen = popupSeen.get(bar);
	if (!seen) popupSeen.set(bar, (seen = new Map<string, { label: string; svg: string }>()));
	return seen;
};

/** The popup the current selection gets: over images when only image cards are selected. */
function popupOf(canvas: CanvasLike): Bar {
	return popupFor([...canvas.selection].map((item) => ({ image: isNode(item) && isImageCard(item) })));
}

const classes = (el: Element | null | undefined) => (el ? [...el.classList] : []);

/** The buttons of a bar as they stand, without the added ones. */
function buttonsOf(canvas: CanvasLike, bar: Bar): BarButton[] {
	const els =
		bar === "bottom"
			? [...canvas.cardMenuEl.querySelectorAll<HTMLElement>(`:scope > .canvas-card-menu-button:not(.${CUSTOM})`)]
			: bar === "side"
				? [...canvas.canvasControlsEl.querySelectorAll<HTMLElement>(`:scope > .canvas-control-group:not(.${CUSTOM_GROUP}) > .canvas-control-item`)]
				: [...(canvas.menu?.menuEl.querySelectorAll<HTMLElement>(`:scope > .clickable-icon:not(.${CUSTOM})`) ?? [])];
	const labels = els.map((el) => el.getAttribute("aria-label") ?? "");
	const keys = buttonKeys(
		els.map((el, i) => {
			const icon = classes(el.querySelector("svg"));
			return { classes: classes(el), groupClasses: bar === "side" ? classes(el.parentElement) : [], iconClasses: icon, label: labels[i]!, ...(isPopupBar(bar) ? { iconName: icon.find((c) => c !== "svg-icon") } : {}) };
		}),
	);
	return els.map((el, i) => ({ el, key: keys[i]!, label: buttonLabel(labels[i]!) || keys[i]! }));
}

/** Runs a command for this canvas, as if it had been picked from the palette there. */
function run(ctx: Ctx, canvas: CanvasLike, button: CustomButton): void {
	ctx.app.workspace.setActiveLeaf(canvas.view.leaf, { focus: true });
	if (!commandRunner(ctx.app)?.executeCommandById(button.command)) new Notice(ctx.t("barButtons.unavailable", { name: button.name }));
}

/** Hidden keys that apply on this canvas: tutorials point at the buttons, so their boards keep all of them (but the one about this module). */
function hiddenOn(ctx: Ctx, canvas: CanvasLike): Set<string> {
	const tutorial = canvas.view.file ? (canvas.getData() as unknown as Record<string, unknown>)[TUTORIAL_KEY] : undefined;
	return tutorial !== undefined && tutorial !== BARS_TUTORIAL ? new Set() : hiddenKeys(ctx.settings);
}

/**
 * The popup over a selection, as set: buttons taken off are hidden, added commands come last.
 * A selection of images only gets the image popup's settings. Runs after every rebuild of the
 * popup (each selection).
 */
function applyToPopup(ctx: Ctx, menu: CanvasMenuLike): void {
	const canvas = menu.canvas;
	const el = menu.menuEl;
	if (!el.isConnected || canvas.selection.size === 0) return;
	const bar = popupOf(canvas);
	el.querySelectorAll(`:scope > .${CUSTOM}`).forEach((b) => b.remove());
	const hidden = hiddenOn(ctx, canvas);
	for (const b of buttonsOf(canvas, bar)) {
		seenOn(bar).set(b.key, { label: b.label, svg: b.el.querySelector("svg")?.outerHTML ?? "" });
		b.el.toggleClass(HIDDEN, hidden.has(hiddenKey(bar, b.key)));
	}
	for (const button of ctx.settings.custom) {
		if (button.bar !== bar) continue;
		const b = el.createEl("button", { cls: `clickable-icon ${CUSTOM}`, attr: { "aria-label": button.name, "data-opc-custom": button.id } });
		setIcon(b, button.icon);
		setTooltip(b, button.name, { placement: "top" });
		b.addEventListener("click", () => run(ctx, canvas, button));
	}
	applyOrder(ctx, canvas, bar);
	// Centered again over the selection, with its new width.
	menu.render(false);
}

function mountCustom(ctx: Ctx, canvas: CanvasLike): void {
	canvas.wrapperEl.querySelectorAll(`.canvas-card-menu .${CUSTOM}, .canvas-controls .${CUSTOM}, .${CUSTOM_GROUP}`).forEach((el) => el.remove());
	const side = ctx.settings.custom.filter((b) => b.bar === "side");
	const group = side.length ? canvas.canvasControlsEl.createDiv({ cls: `canvas-control-group mod-raised ${CUSTOM_GROUP}` }) : null;
	for (const button of ctx.settings.custom) {
		if (isPopupBar(button.bar)) continue;
		const el = button.bar === "side" ? group!.createDiv({ cls: `canvas-control-item ${CUSTOM}` }) : canvas.cardMenuEl.createDiv({ cls: `canvas-card-menu-button opc-card-button ${CUSTOM}` });
		if (button.bar === "bottom") el.dataset.opcOrder = LAST_ORDER;
		el.dataset.opcCustom = button.id;
		setIcon(el, button.icon);
		setTooltip(el, button.name, { placement: button.bar === "side" ? "left" : "top" });
		el.setAttribute("aria-label", button.name);
		el.addEventListener("click", () => run(ctx, canvas, button));
	}
}

/**
 * The order chosen for a bar, with CSS `order` (the bars are flex boxes): the app's own elements
 * stay where they are. On the side bar a group of buttons stays together, placed by its first one.
 */
function applyOrder(ctx: Ctx, canvas: CanvasLike, bar: Bar): void {
	const saved = ctx.settings.order[bar];
	const entries = [...buttonsOf(canvas, bar).map((b) => ({ key: b.key, el: b.el })), ...customEls(canvas, bar).map((el) => ({ key: customKey(el.dataset.opcCustom ?? ""), el }))];
	entries.forEach((e, natural) => e.el.setCssProps({ order: saved ? String(orderOf(e.key, natural, saved)) : "" }));
	if (bar !== "side") return;
	for (const group of Array.from(canvas.canvasControlsEl.children) as HTMLElement[]) {
		const orders = (Array.from(group.children) as HTMLElement[]).map((c) => Number(c.style.order)).filter((n) => Number.isFinite(n) && n > 0);
		group.setCssProps({ order: saved && orders.length ? String(Math.min(...orders)) : "" });
	}
}

/** The added buttons of a bar, as they stand. */
function customEls(canvas: CanvasLike, bar: Bar): HTMLElement[] {
	const root = bar === "bottom" ? canvas.cardMenuEl : bar === "side" ? canvas.canvasControlsEl : popupOf(canvas) === bar ? canvas.menu?.menuEl : null;
	return root ? (Array.from(root.querySelectorAll<HTMLElement>(`.${CUSTOM}[data-opc-custom]`))) : [];
}

/** Puts the settings on one canvas. Safe to repeat: it changes the bars only when they differ. */
function applyTo(ctx: Ctx, canvas: CanvasLike, mounted: WeakMap<CanvasLike, string>): void {
	const shape = JSON.stringify(ctx.settings.custom);
	if (mounted.get(canvas) !== shape) {
		mounted.set(canvas, shape);
		mountCustom(ctx, canvas);
	}
	const hidden = hiddenOn(ctx, canvas);
	for (const bar of BARS) if (!isPopupBar(bar)) for (const b of buttonsOf(canvas, bar)) b.el.toggleClass(HIDDEN, hidden.has(hiddenKey(bar, b.key)));
	// A group or a bar with nothing left in it goes too.
	for (const group of canvas.canvasControlsEl.querySelectorAll<HTMLElement>(":scope > .canvas-control-group")) group.toggleClass(HIDDEN, group.childElementCount > 0 && [...group.children].every((c) => c.hasClass(HIDDEN)));
	canvas.cardMenuEl.toggleClass(HIDDEN, [...canvas.cardMenuEl.children].every((c) => c.hasClass(HIDDEN)));
	applyOrder(ctx, canvas, "bottom");
	applyOrder(ctx, canvas, "side");
	// Modules add their side groups after ours: the added buttons stay last.
	const group = canvas.canvasControlsEl.querySelector(`:scope > .${CUSTOM_GROUP}`);
	if (group && group.nextElementSibling) canvas.canvasControlsEl.appendChild(group);
}

/** Lists every command of the app: its own, this plugin's and other plugins'. */
class CommandSuggest extends FuzzySuggestModal<Command> {
	constructor(
		app: App,
		placeholder: string,
		private readonly commands: Command[],
		private readonly onPick: (command: Command) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
	}

	getItems(): Command[] {
		return this.commands;
	}

	getItemText(command: Command): string {
		return command.name;
	}

	onChooseItem(command: Command): void {
		this.onPick(command);
	}
}

/** The bars as lists: a switch for each button, added commands with their name and icon. */
/** An entry of an Obsidian menu: an item (with a title) or a separator. */
interface MenuEntry {
	titleEl?: HTMLElement;
	iconEl?: HTMLElement;
	dom?: HTMLElement;
}

/** The icon id of a menu item ("lucide-copy"), for the list in Customize the bars. */
function iconOf(iconEl: HTMLElement | undefined): string {
	const svg = iconEl?.querySelector("svg");
	return Array.from(svg?.classList ?? []).find((c) => c !== "svg-icon") ?? "";
}

/** Without separators at the start, at the end or two in a row (items around them were taken off). */
function tidySeparators(items: MenuEntry[]): MenuEntry[] {
	const out: MenuEntry[] = [];
	for (const i of items) {
		const sep = !i.titleEl && !!i.dom?.hasClass("menu-separator");
		if (sep && (out.length === 0 || (!out[out.length - 1]!.titleEl && out[out.length - 1]!.dom?.hasClass("menu-separator")))) {
			i.dom?.remove();
			continue;
		}
		out.push(i);
	}
	while (out.length && !out[out.length - 1]!.titleEl && out[out.length - 1]!.dom?.hasClass("menu-separator")) out.pop()?.dom?.remove();
	return out;
}

class BarsModal extends Modal {
	constructor(
		private readonly ctx: Ctx,
		/** Null when no canvas is open: the bars of canvases can't be listed then. */
		private readonly canvas: CanvasLike | null,
	) {
		super(ctx.app);
	}

	override onOpen(): void {
		this.setTitle(this.ctx.t("barButtons.edit.name"));
		this.modalEl.addClass("opc-bars-modal");
		this.render();
	}

	override onClose(): void {
		this.contentEl.empty();
	}

	/** The part of the dialog that scrolls (under the search box and the section icons). */
	private scrollEl: HTMLElement | null = null;
	private query = "";

	private render(): void {
		const { ctx, contentEl } = this;
		// Keep the place (and the typing in the search box) when the list is drawn again.
		const top = this.scrollEl?.scrollTop ?? 0;
		const searching = activeDocument.activeElement?.hasClass("opc-bars-search") ?? false;
		contentEl.empty();
		const head = contentEl.createDiv({ cls: "opc-bars-head" });
		const search = head.createDiv({ cls: "search-input-container" }).createEl("input", { type: "search", cls: "opc-bars-search", attr: { placeholder: ctx.t("barButtons.search"), "aria-label": ctx.t("barButtons.search"), spellcheck: "false" } });
		search.value = this.query;
		search.addEventListener("input", () => {
			this.query = search.value;
			this.filter();
			if (this.scrollEl) this.scrollEl.scrollTop = 0;
		});
		const scroll = (this.scrollEl = contentEl.createDiv({ cls: "opc-bars-scroll" }));
		this.renderNav(head, scroll);
		for (const bar of BARS) this.renderBar(scroll.createDiv({ cls: "opc-bars-section", attr: { "data-section": bar } }), bar);
		for (const bar of TOP_BARS) this.renderTop(scroll.createDiv({ cls: "opc-bars-section", attr: { "data-section": bar } }), bar);
		for (const kind of MENU_KEYS) this.renderMenu(scroll.createDiv({ cls: "opc-bars-section", attr: { "data-section": kind } }), kind);
		new Setting(scroll)
			.addButton((button) =>
				button
					.setButtonText(ctx.t("barButtons.restore"))
					.setDestructive()
					.onClick(async () => {
						await switchButtonHost.api?.setInNotes(true);
						const menus = ctx.settings.menus;
						void this.save({ hidden: [], shown: [], custom: [], order: {}, menus: { context: { ...menus.context, hidden: [], allVault: false }, more: { ...menus.more, hidden: [], allVault: false } } });
					}),
			)
			.settingEl.addClass("opc-bars-extra");
		this.filter();
		scroll.scrollTop = top;
		if (searching) {
			search.focus();
			search.setSelectionRange(search.value.length, search.value.length);
		}
	}

	/**
	 * Shows only the rows whose name has every word of the search (a section whose own name matches
	 * keeps all its rows); hints and buttons step aside while searching.
	 */
	private filter(): void {
		const scroll = this.scrollEl;
		if (!scroll) return;
		const norm = (text: string) => text.toLocaleLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
		const words = norm(this.query).split(/\s+/).filter(Boolean);
		const has = (text: string) => words.every((w) => norm(text).includes(w));
		scroll.toggleClass("is-searching", words.length > 0);
		let any = false;
		for (const section of Array.from(scroll.querySelectorAll<HTMLElement>(".opc-bars-section"))) {
			const title = section.querySelector(".setting-item-heading .setting-item-name")?.textContent ?? "";
			const all = words.length === 0 || has(title);
			let shown = 0;
			for (const row of Array.from(section.querySelectorAll<HTMLElement>(".opc-bars-row"))) {
				const ok = all || has(row.querySelector(".setting-item-name")?.textContent ?? "");
				row.toggleClass("opc-bars-filtered", !ok);
				if (ok) shown++;
			}
			const visible = all || shown > 0;
			section.toggleClass("opc-bars-filtered", !visible);
			any ||= visible;
		}
		const empty = scroll.querySelector(".opc-bars-no-match");
		if (!any && !empty) scroll.createDiv({ cls: "opc-bars-no-match setting-item-description", text: this.ctx.t("barButtons.noMatch") });
		else if (any) empty?.remove();
	}

	/** A bar's section: its buttons (switch off, drag into order), its hint, Add a command. */
	private renderBar(sectionEl: HTMLElement, bar: Bar): void {
		const { ctx } = this;
		{
			new Setting(sectionEl)
				.setName(ctx.t(bar === "bottom" ? "barButtons.bottom" : bar === "side" ? "barButtons.side" : bar === "popup" ? "barButtons.popup" : "barButtons.image"))
				.setHeading()
				.settingEl.dataset.section = bar;
			if (!this.canvas) {
				new Setting(sectionEl).setDesc(ctx.t("barButtons.noCanvas")).settingEl.addClass("opc-bars-extra");
				return;
			}
			const rows = this.rowsOf(this.canvas, bar);
			const keys = sortKeys(
				rows.map((r) => r.key),
				ctx.settings.order[bar],
			);
			const byKey = new Map(rows.map((r) => [r.key, r]));
			const list = sectionEl.createDiv({ cls: "opc-bars-list" });
			for (const key of keys) this.row(list, bar, byKey.get(key)!);
			this.dragToOrder(list, bar);
			if (bar === "popup") new Setting(sectionEl).setDesc(ctx.t("barButtons.popupHint")).settingEl.addClass("opc-bars-extra");
			if (bar === "image") new Setting(sectionEl).setDesc(ctx.t("barButtons.imageHint")).settingEl.addClass("opc-bars-extra");
			new Setting(sectionEl).addButton((button) => button.setButtonText(ctx.t("barButtons.add")).onClick(() => this.addTo(bar))).settingEl.addClass("opc-bars-extra");
		}
	}

	/**
	 * Icons at the top, one per section (the bars, the right-click menu, the ⋮ menu): a press jumps
	 * to that section; the one in view is marked while scrolling.
	 */
	private renderNav(head: HTMLElement, scroll: HTMLElement): void {
		const { ctx } = this;
		const nav = head.createDiv({ cls: "opc-bars-nav", attr: { role: "tablist" } });
		/** Where a section starts in the scrolling list. */
		const sectionTop = (id: string) => {
			const el = scroll.querySelector<HTMLElement>(`.opc-bars-section[data-section="${id}"]`);
			return el ? el.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop : null;
		};
		const sections: [string, string, string][] = [
			["bottom", "panel-bottom", ctx.t("barButtons.bottom")],
			["side", "panel-right", ctx.t("barButtons.side")],
			["popup", "message-square", ctx.t("barButtons.popup")],
			["image", "image", ctx.t("barButtons.image")],
			["top-note", "panel-top", ctx.t("barButtons.top.note")],
			["top-canvas", "app-window", ctx.t("barButtons.top.canvas")],
			["context", "mouse-pointer-click", ctx.t("barButtons.menu.context")],
			["more", "more-vertical", ctx.t("barButtons.menu.more")],
		];
		const buttons = new Map<string, HTMLElement>();
		for (const [id, icon, label] of sections) {
			const b = nav.createEl("button", { cls: "clickable-icon opc-bars-nav-item", attr: { role: "tab", "aria-label": label, "data-section": id } });
			setIcon(b, icon);
			setTooltip(b, label, { placement: "bottom" });
			b.addEventListener("click", () => {
				// A jump shows the whole list again.
				if (this.query) {
					this.query = "";
					const input = head.querySelector<HTMLInputElement>(".opc-bars-search");
					if (input) input.value = "";
					this.filter();
				}
				const at = sectionTop(id);
				if (at !== null) scroll.scrollTo({ top: at, behavior: "smooth" });
			});
			buttons.set(id, b);
		}
		const mark = () => {
			let current = sections[0]![0];
			for (const [id] of sections) {
				const at = sectionTop(id);
				if (at !== null && at - 8 <= scroll.scrollTop) current = id;
			}
			for (const [id, b] of buttons) b.toggleClass("is-active", id === current);
		};
		scroll.addEventListener("scroll", mark, { passive: true });
		window.requestAnimationFrame(mark);
	}


	/** The top bar of tabs: a switch for each part it has shown. */
	private renderTop(el: HTMLElement, bar: TopBar): void {
		const { ctx } = this;
		const where = bar === "top-note" ? "note" : "canvas";
		new Setting(el).setName(ctx.t(`barButtons.top.${where}`)).setHeading().settingEl.dataset.section = bar;
		new Setting(el).setDesc(ctx.t(`barButtons.top.${where}Hint`)).settingEl.addClass("opc-bars-extra");
		const list = el.createDiv({ cls: "opc-bars-list" });
		const seen = seenOnTop(bar);
		const keys = new Set(seen.keys());
		for (const k of ctx.settings.hidden) if (k.startsWith(`${bar}:`)) keys.add(k.slice(bar.length + 1));
		keys.delete(SWITCH_KEY);
		// The switch button is part of a canvas: here it can only be kept out of the other tabs.
		for (const key of [...(bar === "top-note" && switchButtonHost.api ? [SWITCH_KEY] : []), ...keys]) {
			const part = seen.get(key);
			const own = key === SWITCH_KEY ? (["canvasMarkdown.cmd.toggle", "arrow-left-right"] as const) : key === "mode" ? (["barButtons.top.mode", "book-open"] as const) : key === "title" ? (["barButtons.top.title", "heading"] as const) : null;
			const row = new Setting(list).setName(own ? ctx.t(own[0]) : (part?.label ?? key));
			if (key === SWITCH_KEY) row.setDesc(ctx.t("barButtons.top.switchHint"));
			row.settingEl.addClass("opc-bars-row");
			row.settingEl.dataset.key = key;
			this.rowIcon(row, (icon) => {
				if (own) setIcon(icon, own[1]);
				else if (part?.svg) icon.appendChild(sanitizeHTMLToDom(part.svg));
			});
			const id = hiddenKey(bar, key);
			row.addToggle((toggle) =>
				toggle
					.setTooltip(ctx.t("barButtons.show"))
					.setValue(key === SWITCH_KEY ? switchButtonHost.api!.inNotes() : !ctx.settings.hidden.includes(id))
					.onChange((shown) => void (key === SWITCH_KEY ? switchButtonHost.api?.setInNotes(shown) : ctx.updateSettings(showButton(ctx.settings, id, shown)))),
			);
		}
	}

	/** The right-click menu or the ⋮ menu: where it applies, and a switch per item it has shown. */
	private renderMenu(contentEl: HTMLElement, kind: MenuKey): void {
		const { ctx } = this;
		const choice = () => ctx.settings.menus[kind];
		const setChoice = (patch: Partial<MenuChoice>) => this.save({ menus: { ...ctx.settings.menus, [kind]: { ...choice(), ...patch } } });
		const heading = new Setting(contentEl).setName(ctx.t(kind === "context" ? "barButtons.menu.context" : "barButtons.menu.more")).setHeading();
		heading.settingEl.addClass("opc-bars-menu-heading");
		heading.settingEl.dataset.menu = kind;
		heading.settingEl.dataset.section = kind;
		new Setting(contentEl)
			.setName(ctx.t("barButtons.menu.allVault"))
			.setDesc(ctx.t(kind === "context" ? "barButtons.menu.allVault.context" : "barButtons.menu.allVault.more"))
			.addToggle((tg) => tg.setValue(choice().allVault).onChange((v) => void setChoice({ allVault: v })))
			.settingEl.addClass("opc-bars-menu-scope", "opc-bars-extra");
		new Setting(contentEl).setDesc(ctx.t(kind === "context" ? "barButtons.menu.hint.context" : "barButtons.menu.hint.more")).settingEl.addClass("opc-bars-extra");
		const items = [...choice().seen];
		for (const title of choice().hidden) if (!items.some((i) => i.title === title)) items.push({ title, icon: "" });
		const list = contentEl.createDiv({ cls: "opc-bars-list opc-bars-menu-list", attr: { "data-menu": kind } });
		if (!items.length) list.createDiv({ cls: "setting-item-description opc-bars-menu-empty", text: ctx.t("barButtons.menu.empty") });
		for (const item of items) {
			const row = new Setting(list).setName(item.title);
			row.settingEl.addClass("opc-bars-row");
			row.settingEl.dataset.key = item.title;
			if (item.icon) this.rowIcon(row, (el) => setIcon(el, item.icon));
			row.addToggle((toggle) =>
				toggle
					.setTooltip(ctx.t("barButtons.show"))
					.setValue(!choice().hidden.includes(item.title))
					.onChange((shown) => void setChoice({ hidden: shown ? choice().hidden.filter((t) => t !== item.title) : [...choice().hidden, item.title] })),
			);
		}
	}

	private async save(patch: Partial<BarButtonsSettings>): Promise<void> {
		await this.ctx.updateSettings(patch);
		this.render();
	}

	private rowIcon(row: Setting, draw: (el: HTMLElement) => void): void {
		const icon = createSpan({ cls: "opc-bars-icon" });
		draw(icon);
		row.nameEl.prepend(icon);
	}

	/**
	 * The rows of a bar: its buttons and the commands added to it. The popup shows only the
	 * buttons that fit what is selected, so its list names those it has shown since Obsidian
	 * started, and those taken off.
	 */
	private rowsOf(canvas: CanvasLike, bar: Bar): Row[] {
		const { ctx } = this;
		const rows: Row[] = [];
		if (isPopupBar(bar)) {
			// What the popup shows right now, if something is selected.
			if (canvas.selection.size && popupOf(canvas) === bar)
				for (const b of buttonsOf(canvas, bar)) seenOn(bar).set(b.key, { label: b.label, svg: b.el.querySelector("svg")?.outerHTML ?? "" });
			const keys = new Set(seenOn(bar).keys());
			for (const k of ctx.settings.hidden) if (k.startsWith(`${bar}:`)) keys.add(k.slice(bar.length + 1));
			for (const key of keys) {
				const seen = seenOn(bar).get(key);
				rows.push({
					key,
					label: seen?.label ?? key,
					icon: (el) => {
						if (seen?.svg) el.appendChild(sanitizeHTMLToDom(seen.svg));
					},
				});
			}
		} else
			for (const b of buttonsOf(canvas, bar)) {
				const svg = b.el.querySelector("svg");
				rows.push({
					key: b.key,
					label: b.label,
					icon: (el) => {
						if (svg) el.appendChild(svg.cloneNode(true));
					},
				});
			}
		for (const c of ctx.settings.custom) if (c.bar === bar) rows.push({ key: customKey(c.id), label: c.name, icon: (el) => setIcon(el, c.icon), custom: c });
		return rows;
	}

	/** One button: a handle to drag it up or down, then a switch (or, for an added one, change and remove). */
	private row(list: HTMLElement, bar: Bar, r: Row): void {
		const { ctx } = this;
		const row = new Setting(list).setName(r.label);
		row.settingEl.addClass("opc-bars-row");
		row.settingEl.dataset.key = r.key;
		this.rowIcon(row, r.icon);
		const grip = createSpan({ cls: "opc-bars-grip", attr: { "aria-label": ctx.t("barButtons.drag") } });
		setIcon(grip, "grip-vertical");
		setTooltip(grip, ctx.t("barButtons.drag"));
		row.nameEl.prepend(grip);
		const custom = r.custom;
		if (custom) {
			row.addExtraButton((button) =>
				button
					.setIcon("pencil")
					.setTooltip(ctx.t("barButtons.change"))
					.onClick(() => this.pickLook(custom.name, custom.icon, (name, icon) => void this.save({ custom: ctx.settings.custom.map((c) => (c.id === custom.id ? { ...c, name, icon } : c)) }))),
			);
			row.addExtraButton((button) =>
				button
					.setIcon("trash-2")
					.setTooltip(ctx.t("barButtons.remove"))
					.onClick(() => void this.save({ custom: ctx.settings.custom.filter((c) => c.id !== custom.id) })),
			);
			return;
		}
		const key = hiddenKey(bar, r.key);
		row.addToggle((toggle) =>
			toggle
				.setTooltip(ctx.t("barButtons.show"))
				.setValue(!hiddenKeys(ctx.settings).has(key))
				.onChange((shown) => void ctx.updateSettings(showButton(ctx.settings, key, shown))),
		);
	}

	/**
	 * Drag a row by its handle, up or down (mouse, finger or pen): the row moves along while
	 * dragging, and the bar takes the new order when it is let go.
	 */
	private dragToOrder(list: HTMLElement, bar: Bar): void {
		let drag: { row: HTMLElement; pointer: number; startKeys: string[] } | null = null;
		const keys = () => (Array.from(list.children) as HTMLElement[]).map((el) => el.dataset.key ?? "").filter(Boolean);
		list.addEventListener("pointerdown", (evt) => {
			const grip = (evt.target as HTMLElement | null)?.closest?.(".opc-bars-grip");
			const row = grip?.closest<HTMLElement>(".opc-bars-row");
			if (!grip || !row || (evt.pointerType === "mouse" && evt.button !== 0)) return;
			evt.preventDefault();
			drag = { row, pointer: evt.pointerId, startKeys: keys() };
			row.addClass("is-dragging");
			try {
				list.setPointerCapture(evt.pointerId);
			} catch {
				// The drag still works while the pointer stays over the list.
			}
		});
		list.addEventListener("pointermove", (evt) => {
			const d = drag;
			if (!d || evt.pointerId !== d.pointer) return;
			evt.preventDefault();
			// The row goes before the first row whose middle is below the pointer.
			const others = (Array.from(list.children) as HTMLElement[]).filter((el) => el !== d.row);
			const before = others.find((el) => {
				const r = el.getBoundingClientRect();
				return evt.clientY < r.top + r.height / 2;
			});
			if (before) {
				if (d.row.nextElementSibling !== before) list.insertBefore(d.row, before);
			} else if (list.lastElementChild !== d.row) list.appendChild(d.row);
		});
		const end = (evt: PointerEvent) => {
			const d = drag;
			if (!d || evt.pointerId !== d.pointer) return;
			drag = null;
			d.row.removeClass("is-dragging");
			const next = keys();
			if (next.join("\n") !== d.startKeys.join("\n")) void this.save({ order: { ...this.ctx.settings.order, [bar]: next } });
		};
		list.addEventListener("pointerup", end);
		list.addEventListener("pointercancel", end);
	}

	private pickLook(name: string, icon: string, done: (name: string, icon: string) => void): void {
		new IconPickerModal(this.ctx.app, this.ctx.t, { title: this.ctx.t("barButtons.look"), name, icon }, (r) => done(r.name, r.icon)).open();
	}

	private addTo(bar: Bar): void {
		const { ctx } = this;
		const commands = commandRunner(ctx.app)?.listCommands() ?? [];
		new CommandSuggest(ctx.app, ctx.t("barButtons.pick"), commands, (command) =>
			this.pickLook(command.name, command.icon ?? "lucide-terminal", (name, icon) => void this.save({ custom: [...ctx.settings.custom, { id: randomId(8), bar, command: command.id, icon, name }] })),
		).open();
	}
}

const openBars = (ctx: Ctx) => new BarsModal(ctx, ctx.activeCanvas() ?? ctx.canvases()[0] ?? null).open();

/**
 * The bottom bar, the side bar and the popup over a selection, your way: any button can be taken
 * off, and any command of the app (its own, this plugin's or another plugin's) can be added as a
 * button. Parts of the tabs' top bar and items of the menus can be taken off too.
 */
export const barButtonsModule = defineModule<BarButtonsSettings>({
	id: "bar-buttons",
	name: "barButtons.name",
	description: "barButtons.desc",
	group: "interaction",
	defaultEnabled: true,
	defaultSettings: { hidden: [], shown: [], custom: [], order: {}, menus: emptyMenus() },
	sanitizeSettings: (raw) => sanitizeBarSettings(raw),

	enable(ctx) {
		const { app } = ctx;
		const mounted = new WeakMap<CanvasLike, string>();

		// The right-click and ⋮ menus: where the choices apply, and the items taken off.
		const syncScope = () => {
			for (const kind of MENU_KEYS) ctx.menus.setScope(kind, ctx.settings.menus[kind].allVault);
		};
		syncScope();
		ctx.onSettingsChange(syncScope);
		ctx.register(() => {
			for (const kind of MENU_KEYS) ctx.menus.setScope(kind, false);
		});
		ctx.register(
			ctx.menus.onShow(({ menu, kind, applies }) => {
				if (!kind || !applies) return;
				const choice = ctx.settings.menus[kind];
				const items = (menu as unknown as { items: MenuEntry[] }).items;
				if (!Array.isArray(items)) return;
				const titled = items.filter((i) => i.titleEl);
				const seen = addSeen(
					choice.seen,
					titled.map((i) => ({ title: itemTitle(i.titleEl!.textContent), icon: iconOf(i.iconEl) })),
				);
				if (seen) void ctx.updateSettings({ menus: { ...ctx.settings.menus, [kind]: { ...choice, seen } } });
				if (!choice.hidden.length) return;
				const hidden = new Set(choice.hidden);
				const kept = items.filter((i) => !(i.titleEl && hidden.has(itemTitle(i.titleEl.textContent))));
				if (kept.length === items.length) return;
				for (const i of items) if (!kept.includes(i)) i.dom?.remove();
				(menu as unknown as { items: MenuEntry[] }).items = tidySeparators(kept);
			}),
		);
		ctx.onCanvas((canvas) => {
			const apply = () => applyTo(ctx, canvas, mounted);
			apply();
			// Modules and other plugins add their buttons at their own pace.
			const observer = new MutationObserver(apply);
			observer.observe(canvas.cardMenuEl, { childList: true });
			observer.observe(canvas.canvasControlsEl, { childList: true, subtree: true });
			return () => {
				observer.disconnect();
				canvas.wrapperEl.querySelectorAll(`.${CUSTOM}, .${CUSTOM_GROUP}`).forEach((el) => el.remove());
				canvas.wrapperEl.querySelectorAll(`.${HIDDEN}`).forEach((el) => el.removeClass(HIDDEN));
				mounted.delete(canvas);
				if (canvas.selection.size) canvas.menu?.render(true);
			};
		});
		ctx.on("data-load", (canvas) => applyTo(ctx, canvas, mounted));
		// After the other modules have put their buttons in the popup.
		ctx.on("menu-render", (menu) => queueMicrotask(() => applyToPopup(ctx, menu)));
		ctx.onSettingsChange(() => {
			for (const canvas of ctx.canvases()) {
				applyTo(ctx, canvas, mounted);
				if (canvas.selection.size) canvas.menu?.render(true);
			}
		});
		// The top bar of every tab. Obsidian and other plugins add to it at their own pace.
		const watched = new Map<HTMLElement, MutationObserver>();
		const applyTop = () => {
			for (const [header, observer] of watched)
				if (!header.isConnected) {
					observer.disconnect();
					watched.delete(header);
				}
			const all = hiddenKeys(ctx.settings);
			const boards = ctx.canvases();
			applyTopBars(
				app,
				HIDDEN,
				(leaf, bar) => {
					const canvas = bar === "top-canvas" ? boards.find((c) => c.view.leaf === leaf) : undefined;
					return canvas ? hiddenOn(ctx, canvas) : all;
				},
				(header) => {
					const actions = header.querySelector(".view-actions");
					if (!actions || watched.has(header)) return;
					const observer = new MutationObserver(applyTop);
					observer.observe(actions, { childList: true });
					watched.set(header, observer);
				},
			);
		};
		app.workspace.onLayoutReady(applyTop);
		ctx.registerEvent(app.workspace.on("layout-change", applyTop));
		ctx.registerEvent(app.workspace.on("active-leaf-change", applyTop));
		ctx.on("data-load", applyTop);
		ctx.onSettingsChange(applyTop);
		ctx.register(() => {
			for (const [header, observer] of watched) {
				observer.disconnect();
				header.querySelectorAll(`.${HIDDEN}`).forEach((el) => el.removeClass(HIDDEN));
			}
			watched.clear();
		});
		// The menu of the settings button on the side bar, where people look for this.
		const patched = new WeakSet<object>();
		ctx.onCanvas((canvas) => {
			const proto = Object.getPrototypeOf(canvas) as CanvasLike;
			if (patched.has(proto)) return;
			patched.add(proto);
			ctx.patch("canvas.showQuickSettingsMenu (bars)", proto, {
				showQuickSettingsMenu: (next) =>
					function (this: CanvasLike, menu: Menu) {
						next.call(this, menu);
						menu.addItem((item) =>
							item
								.setSection("canvas")
								.setTitle(ctx.t("barButtons.edit.name"))
								.setIcon("sliders-horizontal")
								.onClick(() => new BarsModal(ctx, this).open()),
						);
					},
			});
		});
		ctx.addCommand({
			id: "customize",
			name: ctx.t("barButtons.edit.name"),
			icon: "sliders-horizontal",
			callback: () => openBars(ctx),
		});
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("barButtons.edit.name"))
			.setDesc(ctx.t("barButtons.edit.desc"))
			.addButton((b) =>
				b.setButtonText(ctx.t("barButtons.edit")).onClick(() => openBars(ctx)),
			);
	},
});
