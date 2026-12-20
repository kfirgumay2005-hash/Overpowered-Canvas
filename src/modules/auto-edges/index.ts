import { Setting, TFile, debounce } from "obsidian";
import { defineModule } from "../../core/module";
import type { CanvasEdgeData } from "../../data/json-canvas";
import type { CanvasLike, CanvasNodeLike } from "../../internals/types";
import { nodeType, randomId } from "../shared";
import { logError } from "../../core/log";
import { mergeWithDefaults } from "../../settings/settings";
import { desiredAutoEdges, edgeChanges, withLink, type NoteEdge } from "./logic";

/** A property name, shown as an example (data, not prose). */
const EXAMPLE_PROPERTY = "canvas-edges";

interface AutoEdgesSettings {
	property: string;
	/** Edges drawn or deleted between note cards are written into the first note's property. */
	writeBack: boolean;
	/** With writeBack: an edge's label names the property. */
	labels: boolean;
}

/**
 * Edges between note cards from a frontmatter property (default `canvas-edges`): a note listing
 * [[Other note]] gets an edge to Other note's card. Auto edges are marked in x-opc and removed
 * when the link disappears from the property. Manual edges are never touched.
 */
export const autoEdgesModule = defineModule<AutoEdgesSettings>({
	id: "auto-edges",
	name: "autoEdges.name",
	description: "autoEdges.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: { property: "canvas-edges", writeBack: false, labels: false },
	overlapsWith: ["advanced-canvas"],
	sanitizeSettings: (raw, defaults) => mergeWithDefaults(raw, defaults),

	enable(ctx) {
		const app = ctx.app;
		const mc = app.metadataCache;

		const sync = (canvas: CanvasLike) => {
			const key = ctx.settings.property.trim();
			if (!key || canvas.readonly || !ctx.data.isWritable(canvas)) return;
			// Portal contents ("<portal>~<id>") belong to another canvas.
			const fileNodes = [...canvas.nodes.values()].filter((n) => !n.id.includes("~") && nodeType(n) === "file" && n.file instanceof TFile) as (CanvasNodeLike & { file: TFile })[];
			const desired = desiredAutoEdges(
				fileNodes.map((n) => ({ id: n.id, path: n.file.path, property: mc.getFileCache(n.file)?.frontmatter?.[key] as unknown })),
				(link, source) => mc.getFirstLinkpathDest(link, source)?.path ?? null,
			);
			let changed = false;
			const present = new Set<string>();
			for (const edge of [...canvas.edges.values()]) {
				const k = `${edge.from.node.id}->${edge.to.node.id}`;
				if (ctx.data.edge(edge).get().auto) {
					if (!desired.has(k)) {
						canvas.removeEdge(edge);
						changed = true;
						continue;
					}
				}
				present.add(k);
			}
			const add: CanvasEdgeData[] = [];
			for (const [k, [from, to]] of desired) if (!present.has(k)) add.push({ id: randomId(), fromNode: from, toNode: to, "x-opc": { auto: true } });
			if (add.length) {
				canvas.importData({ nodes: [], edges: add }, false);
				changed = true;
			}
			// Automatic, not a user action: fold into the current undo step.
			if (changed) canvas.overrideHistory();
		};

		const timers = new WeakMap<CanvasLike, ReturnType<typeof debounce>>();
		const schedule = (canvas: CanvasLike) => {
			let d = timers.get(canvas);
			if (!d) timers.set(canvas, (d = debounce(() => sync(canvas), 250, true)));
			d();
		};

		// ---- Edges → properties (off until turned on) ------------------------------------------

		/** The edges between note cards as last written; what loads from the file is not a change. */
		const written = new WeakMap<CanvasLike, { path: string; edges: NoteEdge[] }>();
		const noteEdges = (canvas: CanvasLike): NoteEdge[] =>
			[...canvas.edges.values()].flatMap((e) => {
				const a = e.from.node;
				const b = e.to.node;
				if (e.id.includes("~") || !(a.file instanceof TFile) || !(b.file instanceof TFile) || a.file.extension !== "md") return [];
				return [{ id: e.id, from: a.file.path, to: b.file.path, label: e.label ?? "", fromNode: a.id, toNode: b.id }];
			});
		const remember = (canvas: CanvasLike) => written.set(canvas, { path: canvas.view.file?.path ?? "", edges: noteEdges(canvas) });
		const propertyOf = (label: string) => (ctx.settings.labels && label.trim() && !label.includes("\n") ? label.trim() : ctx.settings.property.trim());
		const writeBack = async (canvas: CanvasLike) => {
			const before = written.get(canvas);
			remember(canvas);
			if (!ctx.settings.writeBack || !before || before.path !== canvas.view.file?.path || canvas.readonly) return;
			// With a label of its own it stands for another property: no longer kept in step with this one.
			for (const e of canvas.edges.values()) if (propertyOf(e.label ?? "") !== propertyOf("") && ctx.data.edge(e).get().auto) ctx.data.edge(e).set({ auto: undefined }, { history: false });
			for (const c of edgeChanges(before.edges, noteEdges(canvas), new Set(canvas.nodes.keys()), propertyOf)) {
				const file = app.vault.getAbstractFileByPath(c.path);
				const target = app.vault.getAbstractFileByPath(c.target);
				if (!c.property || !(file instanceof TFile) || !(target instanceof TFile)) continue;
				const link = `[[${mc.fileToLinktext(target, c.path)}]]`;
				const isTarget = (l: string) => mc.getFirstLinkpathDest(l, c.path)?.path === c.target;
				// Leave the note alone (not even its formatting) when its property already says so.
				if (!withLink(mc.getFileCache(file)?.frontmatter?.[c.property], link, isTarget, c.add)) continue;
				await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
					const next = withLink(fm[c.property], link, isTarget, c.add);
					if (!next) return;
					if (next.length) fm[c.property] = next;
					else delete fm[c.property];
				});
			}
		};
		const writers = new WeakMap<CanvasLike, ReturnType<typeof debounce>>();
		const scheduleWrite = (canvas: CanvasLike) => {
			if (!ctx.settings.writeBack) return;
			let d = writers.get(canvas);
			if (!d) writers.set(canvas, (d = debounce(() => void writeBack(canvas).catch((e: unknown) => logError("[overpowered-canvas] auto-edges: write", e)), 600, true)));
			d();
		};
		for (const hook of ["edge-added", "edge-removed", "edge-set-data"] as const) ctx.on(hook, (e) => scheduleWrite(e.canvas));
		// Writing a label calls none of these; it does save the board.
		ctx.on("save-after", scheduleWrite);
		ctx.on("data-load", (canvas) => {
			written.delete(canvas);
			window.setTimeout(() => remember(canvas));
		});

		ctx.onCanvas((canvas) => {
			remember(canvas);
			schedule(canvas);
		});
		ctx.on("data-load", schedule);
		ctx.on("history-apply", schedule);
		ctx.on("node-added", (node) => nodeType(node) === "file" && schedule(node.canvas));
		ctx.on("node-removed", (node) => schedule(node.canvas));
		ctx.registerEvent(
			mc.on("changed", (file) => {
				if (file.extension !== "md") return;
				for (const canvas of ctx.canvases()) if ([...canvas.nodes.values()].some((n) => n.file === file)) schedule(canvas);
			}),
		);
		ctx.onSettingsChange(() =>
			ctx.canvases().forEach((canvas) => {
				// Turned on: only what changes from now on is written.
				remember(canvas);
				schedule(canvas);
			}),
		);
	},

	renderSettings(el, ctx) {
		new Setting(el)
			.setName(ctx.t("autoEdges.property.name"))
			.setDesc(ctx.t("autoEdges.property.desc"))
			.addText((t) => t.setPlaceholder(EXAMPLE_PROPERTY).setValue(ctx.settings.property).onChange((v) => ctx.updateSettings({ property: v })));
		const labels = () => labelSetting.settingEl.toggle(ctx.settings.writeBack);
		new Setting(el)
			.setName(ctx.t("autoEdges.writeBack.name"))
			.setDesc(ctx.t("autoEdges.writeBack.desc"))
			.addToggle((x) => x.setValue(ctx.settings.writeBack).onChange((v) => void ctx.updateSettings({ writeBack: v }).then(labels)));
		const labelSetting = new Setting(el)
			.setName(ctx.t("autoEdges.labels.name"))
			.setDesc(ctx.t("autoEdges.labels.desc"))
			.addToggle((x) => x.setValue(ctx.settings.labels).onChange((v) => void ctx.updateSettings({ labels: v })));
		labels();
	},
});
