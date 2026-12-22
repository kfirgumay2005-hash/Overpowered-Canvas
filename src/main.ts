import { getLanguage, Notice, Platform, Plugin, setIcon, setTooltip, type EventRef, type Menu } from "obsidian";
import { CanvasHooks } from "./core/canvas-hooks";
import { trackCanvasRects } from "./core/canvas-rect";
import { CanvasTracker } from "./core/canvas-tracker";
import { holdEarlyEmbeds } from "./core/early-embeds";
import { CanvasUi } from "./core/canvas-ui";
import { checkCoexistence } from "./core/coexistence";
import { PublicEvents } from "./core/events";
import { createHistoryApi } from "./core/history";
import { ModuleManager } from "./core/module-manager";
import { Patcher } from "./core/patcher";
import { SaveGuard } from "./core/save-guard";
import { createCanvasDataApi, type CanvasDataApi } from "./data/access";
import { SCHEMA_VERSION } from "./data/schema";
import { createTranslator, hasLocale, isDownload, isRtl, resolveLocale, type LanguageSetting, type Translate } from "./i18n";
import { LanguageFiles } from "./i18n/downloads";
import { ObsidianTextSwitch } from "./i18n/obsidian-texts";
import type { CanvasLike } from "./internals/types";
import { MODULES } from "./modules/registry";
import { moveFilesFolder } from "./settings/files-folder";
import { OpcSettingTab } from "./settings/settings-tab";
import { sanitizeSettings, type PluginSettings } from "./settings/settings";
import { TUTORIALS } from "./tutorials/catalog";
import { TutorialListModal, type TutorialListHost } from "./tutorials/list";
import { TutorialRunner } from "./tutorials/runner";
import { noteNewTutorials } from "./tutorials/news";
import { logError } from "./core/log";
import { fitMenu } from "./ui/menu-fit";
import { configureDebug } from "./core/debug";
import { removeNavControls } from "./ui/nav-controls";
import { ShortcutStore } from "./core/shortcuts/store";
import { MenuKinds } from "./core/menu-kinds";
import { ShortcutsModal } from "./ui/shortcuts-modal";
import { takeOverHelpButton } from "./ui/help-button";

export default class OverpoweredCanvasPlugin extends Plugin {
	declare settings: PluginSettings;
	modules!: ModuleManager;
	/** Exposed for the developer console and diagnostics; not a stable API. */
	patcher = new Patcher();
	hooks!: CanvasHooks;
	private translate!: Translate;
	private languages!: LanguageFiles;
	private readonly obsidianTexts = new ObsidianTextSwitch(() => this.hooks?.canvases() ?? []);
	private readOnlyWarned = new WeakSet<CanvasLike>();
	/** Shows or hides the dot on every tutorials button. */
	private refreshNews: () => void = () => {};
	/** Keys of the canvas shortcuts (the Shortcuts window edits them). */
	shortcuts!: ShortcutStore;

	override async onload(): Promise<void> {
		const stored: unknown = await this.loadData();
		this.settings = sanitizeSettings(stored);
		this.languages = new LanguageFiles(this.app, this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`, this.manifest.version);
		await this.loadLanguage();
		this.register(() => {
			this.turnText(false);
			this.obsidianTexts.stop();
		});
		this.app.workspace.onLayoutReady(() => void this.updateLanguage());
		const releaseEmbeds = holdEarlyEmbeds(this.app, this.patcher);
		this.register(releaseEmbeds);

		const history = createHistoryApi();
		const tracker = new CanvasTracker(this.app, (problems) => {
			logError("[overpowered-canvas] Canvas internals changed; this canvas is left untouched.", problems);
		});
		this.register(trackCanvasRects(tracker));
		const hooks = (this.hooks = new CanvasHooks(this.patcher, tracker));
		const saveGuard = new SaveGuard(this.patcher, tracker, () => this.translate("saveGuard.dropped"));
		this.register(() => saveGuard.setActive(false));
		const shortcuts = (this.shortcuts = new ShortcutStore(() => this.settings.shortcuts, () => this.saveSettings(), Platform.isMacOS));
		const ui = new CanvasUi(hooks, tracker, shortcuts);
		// Right-click and ⋮ menus, told apart for Customize the bars and the menu style.
		const menus = new MenuKinds();
		menus.install(this.app, this, this.patcher);
		const data: CanvasDataApi = createCanvasDataApi(
			history,
			(canvas, found) => this.warnReadOnly(canvas, found),
			(change) => {
				if ("node" in change) hooks.emit("node-extra-change", change.node);
				else if ("edge" in change) hooks.emit("edge-extra-change", change.edge);
				else hooks.emit("root-extra-change", change.root);
			},
		);

		this.modules = new ModuleManager(
			{
				app: this.app,
				plugin: this,
				patcher: this.patcher,
				tracker,
				hooks,
				ui,
				data,
				history,
				events: new PublicEvents(this.app.workspace),
				settings: this.settings,
				shortcuts,
				menus,
				openShortcuts: (query) => this.openShortcuts(query),
				t: () => this.translate,
				saveSettings: () => this.saveSettings(),
				onActiveModulesChange: (count) => saveGuard.setActive(count > 0),
			},
			MODULES,
		);

		// Long canvas menus stay reachable down to their last item.
		const workspace = this.app.workspace as unknown as { on(name: string, cb: (menu: Menu) => void): EventRef };
		for (const name of ["canvas:node-menu", "canvas:edge-menu", "canvas:selection-menu"]) this.registerEvent(
				workspace.on(name, (menu) => {
					fitMenu(menu);
					this.obsidianTexts.contextMenu(menu);
				}),
			);
		this.register(hooks.on("menu-render", (menu) => this.obsidianTexts.cardMenu(menu.menuEl)));

		// The Shortcuts window: a command, the help button of every canvas, the settings.
		this.addCommand({ id: "shortcuts", name: this.translate("shortcuts.title"), icon: "keyboard", callback: () => this.openShortcuts() });
		this.register(
			tracker.subscribe((canvas) =>
				takeOverHelpButton(canvas, {
					label: () => this.translate("shortcuts.title"),
					open: () => this.openShortcuts(),
				}),
			),
		);

		this.register(
			tracker.subscribe((canvas) => {
				this.obsidianTexts.opened(canvas);
				return () => {};
			}),
		);
		const tutorials = this.setupTutorials(tracker, data, history, hooks, !stored);
		this.addSettingTab(
			new OpcSettingTab(this.app, this, {
				settings: this.settings,
				modules: this.modules,
				t: () => this.translate,
				saveSettings: () => this.saveSettings(),
				setLanguage: (language) => this.setLanguage(language),
				languages: this.languages,
				refreshNews: () => this.refreshNews(),
				setDebug: (on) => configureDebug(on, this.translate),
				openShortcuts: () => this.openShortcuts(),
				tutorials,
				applyFilesFolder: async (to) => {
					// Practice boards live in that folder: end a running tutorial first.
					await tutorials.stop();
					const result = await moveFilesFolder(this.app, this.settings.filesFolder, to);
					this.settings.filesFolder = to;
					await this.saveSettings();
					return result;
				},
			}),
		);

		this.app.workspace.onLayoutReady(async () => {
			try {
				await this.modules.startAll();
			} finally {
				releaseEmbeds();
			}
			checkCoexistence(this.app, this.modules, this.settings, () => this.saveSettings(), this.translate);
		});
	}

	override onunload(): void {
		removeNavControls();
		void this.modules?.stopAll();
	}

	/**
	 * Tutorials: each opens a temporary practice board with a coach panel. Listed at the top of
	 * the settings and in a modal from the ribbon, a command and every canvas' side controls.
	 */
	private setupTutorials(tracker: CanvasTracker, data: CanvasDataApi, history: ReturnType<typeof createHistoryApi>, hooks: CanvasHooks, firstRun: boolean): TutorialListHost {
		const added = noteNewTutorials(this.settings.tutorials, TUTORIALS.map((d) => d.id), firstRun);
		if (added) void this.saveSettings();
		const buttons = new Set<{ group: HTMLElement; item: HTMLElement }>();
		let open = () => {};
		const runner = new TutorialRunner({
			app: this.app,
			pluginId: this.manifest.id,
			shortcuts: this.shortcuts,
			modules: this.modules,
			data,
			history,
			hooks,
			catalog: TUTORIALS,
			t: () => this.translate,
			filesFolder: () => this.settings.filesFolder,
			openList: () => open(),
			markDone: (id) => {
				const state = this.settings.tutorials;
				if (state.done.includes(id)) return;
				state.done.push(id);
				state.fresh = state.fresh.filter((x) => x !== id);
				this.refreshNews();
				void this.saveSettings();
			},
		});
		const list: TutorialListHost = {
			app: this.app,
			modules: this.modules,
			catalog: TUTORIALS,
			t: () => this.translate,
			isDone: (id) => this.settings.tutorials.done.includes(id),
			isNew: (id) => this.settings.news !== "off" && this.settings.tutorials.fresh.includes(id),
			listOpened: () => {
				if (!this.settings.tutorials.unread) return;
				this.settings.tutorials.unread = false;
				this.refreshNews();
				void this.saveSettings();
			},
			start: (def) => {
				const state = this.settings.tutorials;
				if (state.fresh.includes(def.id)) {
					state.fresh = state.fresh.filter((id) => id !== def.id);
					this.refreshNews();
					void this.saveSettings();
				}
				void runner.start(def);
			},
			stop: () => runner.stop(),
		};
		open = () => new TutorialListModal(this.app, list).open();
		this.register(() => void runner.stop());
		this.app.workspace.onLayoutReady(() => void runner.cleanUp());
		const showNews = ({ group, item }: { group: HTMLElement; item: HTMLElement }) => {
			const { fresh, unread } = this.settings.tutorials;
			const on = this.settings.news !== "off" && unread && fresh.length > 0;
			group.toggleClass("has-news", on);
			const label = this.translate(on ? "tutorial.openNew" : "tutorial.open");
			item.setAttribute("aria-label", label);
			setTooltip(item, label, { placement: "left" });
		};
		this.refreshNews = () => buttons.forEach(showNews);
		if (added?.length && this.settings.news === "notice") {
			this.app.workspace.onLayoutReady(() => {
				const names = TUTORIALS.filter((d) => added.includes(d.id)).map((d) => this.translate(d.title)).join(", ");
				new Notice(this.translate("tutorial.news", { names }), 15_000).containerEl.addEventListener("click", () => open());
			});
		}
		this.addCommand({ id: "tutorials", name: this.translate("tutorial.open"), icon: "graduation-cap", callback: open });
		this.register(
			tracker.subscribe((canvas) => {
				const group = canvas.wrapperEl.querySelector(".canvas-controls")?.createDiv({ cls: "canvas-control-group mod-raised opc-tutorials-control" });
				if (!group) return () => {};
				const item = group.createDiv({ cls: "canvas-control-item" });
				setIcon(item, "graduation-cap");
				item.addEventListener("click", () => open());
				const button = { group, item };
				buttons.add(button);
				showNews(button);
				return () => {
					buttons.delete(button);
					group.remove();
				};
			}),
		);
		return list;
	}

	/** data.json changed on disk (e.g. synced from another device): adopt it without restarting. */
	override async onExternalSettingsChange(): Promise<void> {
		const next = sanitizeSettings(await this.loadData());
		// Mutate in place: the module manager and settings tab hold this object.
		Object.assign(this.settings, next);
		noteNewTutorials(this.settings.tutorials, TUTORIALS.map((d) => d.id), false);
		this.refreshNews();
		await this.loadLanguage();
		void this.updateLanguage();
		this.shortcuts.notify();
		await this.modules.reconcile();
	}

	/** Opens the Shortcuts window, searching for `query` if given. */
	openShortcuts(query?: string): void {
		// From the settings: they may be a window of their own, which would hide this one.
		const setting = (this.app as unknown as { setting?: { close?(): void; containerEl?: HTMLElement; popout?: unknown } }).setting;
		if (setting?.popout || setting?.containerEl?.isConnected) setting.close?.();
		new ShortcutsModal(
			{
				app: this.app,
				store: this.shortcuts,
				t: () => this.translate,
				pluginId: this.manifest.id,
				pluginName: this.manifest.name,
				moduleOn: (id) => this.modules.status(id) === "enabled",
			},
			query,
		).open();
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	setLanguage(language: LanguageSetting): void {
		this.settings.language = language;
		const locale = resolveLocale(language, getLanguage());
		this.translate = createTranslator(locale);
		this.turnText(isRtl(locale) && hasLocale(locale));
		void this.obsidianTexts.use(language !== "auto" && hasLocale(locale) ? locale : null);
		configureDebug(this.settings.debug, this.translate);
	}

	/**
	 * Every open window: the settings can have one of their own, which is then the active one. A window
	 * opened later takes the classes of the main one.
	 */
	private turnText(rtl: boolean): void {
		const { workspace } = this.app;
		const docs = new Set([workspace.containerEl.doc, activeDocument]);
		workspace.iterateAllLeaves((leaf) => void docs.add(leaf.view.containerEl.doc));
		for (const doc of docs) doc.body.toggleClass("opc-text-rtl", rtl);
	}

	/** The language of the settings, from this device when it was downloaded. */
	private async loadLanguage(): Promise<void> {
		const locale = resolveLocale(this.settings.language, getLanguage());
		if (isDownload(locale)) await this.languages.load(locale);
		this.setLanguage(this.settings.language);
	}

	/**
	 * The language in use is downloaded when it isn't here: Obsidian's own after installing, a chosen one on
	 * the user's other devices, where only the setting arrives. After a plugin update it is brought up to
	 * date. Without a connection it is tried again next time.
	 */
	private async updateLanguage(): Promise<void> {
		const { language } = this.settings;
		const locale = resolveLocale(language, getLanguage());
		if (!isDownload(locale) || this.languages.isCurrent(locale)) return;
		const missing = !hasLocale(locale);
		try {
			await this.languages.download(locale);
		} catch {
			return;
		}
		if (this.settings.language !== language) return;
		this.setLanguage(language);
		if (missing) new Notice(this.translate("settings.language.reload"));
	}

	private warnReadOnly(canvas: CanvasLike, found: number | string): void {
		if (this.readOnlyWarned.has(canvas)) return;
		this.readOnlyWarned.add(canvas);
		new Notice(this.translate("data.newerSchema", { file: canvas.view.file?.path ?? "?", found, supported: SCHEMA_VERSION }), 15_000);
	}
}
