import { Modal, Notice, Setting, type App } from "obsidian";
import { logError } from "../../core/log";
import { defineModule } from "../../core/module";
import type { Translate } from "../../i18n";
import type { CanvasLike } from "../../internals/types";
import { disposeElk, getElk } from "../auto-layout/engine";
import { canvasCommand, canvasDirection, isOffBoard, mutate, randomId, selectedNodes } from "../shared";
import { slideFree } from "../link-board/logic";
import { chartToCanvas } from "./build";
import { parseMermaid, toMermaid } from "./logic";

class ImportModal extends Modal {
	constructor(
		app: App,
		private readonly t: Translate,
		private readonly initial: string,
		private readonly onSubmit: (text: string) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { t, contentEl } = this;
		this.modalEl.addClass("opc-mermaid-modal");
		this.setTitle(t("mermaid.import"));
		contentEl.createEl("p", { cls: "setting-item-description", text: t("mermaid.import.help") });
		const area = contentEl.createEl("textarea", { cls: "opc-mermaid-text", attr: { rows: "12", spellcheck: "false", dir: "ltr", placeholder: "flowchart TD\n    A[Start] --> B{OK?}\n    B -->|Yes| C[End]" } });
		area.value = this.initial;
		const error = contentEl.createEl("p", { cls: "mod-warning opc-mermaid-error" });
		new Setting(contentEl)
			.addButton((b) => b.setButtonText(t("common.cancel")).onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(t("mermaid.import.run"))
					.setCta()
					.onClick(() => {
						if (!parseMermaid(area.value)) return error.setText(t("mermaid.import.bad"));
						this.close();
						this.onSubmit(area.value);
					}),
			);
		window.setTimeout(() => area.focus());
	}

	override onClose(): void {
		this.contentEl.empty();
	}
}

/** Mermaid flowcharts in and out: copy a board (or the selection) as Mermaid text, and turn such text into cards and edges. */
export const mermaidModule = defineModule({
	id: "mermaid",
	name: "mermaid.name",
	description: "mermaid.desc",
	group: "vault",
	defaultEnabled: true,
	defaultSettings: {},

	enable(ctx) {
		const { t } = ctx;
		ctx.register(disposeElk);

		const copy = async (canvas: CanvasLike) => {
			const picked = new Set(selectedNodes(canvas).map((n) => n.id));
			const data = canvas.getData();
			const nodes = (data.nodes ?? []).filter((n) => {
				const live = canvas.nodes.get(n.id);
				return !!live && !isOffBoard(live) && (!picked.size || picked.has(n.id));
			});
			const text = toMermaid(nodes, data.edges ?? []);
			if (!text) return void new Notice(t("mermaid.copy.empty"));
			await navigator.clipboard.writeText(`\`\`\`mermaid\n${text}\n\`\`\``);
			new Notice(t("mermaid.copy.done", { count: nodes.length }));
			ctx.events.emit("mermaid-copied", canvas, nodes.length);
		};

		const insert = async (canvas: CanvasLike, source: string) => {
			const chart = parseMermaid(source);
			if (!chart) return;
			if (canvasDirection(canvas) === "rtl" && chart.direction === "right" && !/\bLR\b/.test(source)) chart.direction = "left";
			try {
				const data = await chartToCanvas(getElk(), chart, () => randomId());
				const c = canvas.posCenter();
				const minX = Math.min(...data.nodes.map((n) => n.x));
				const minY = Math.min(...data.nodes.map((n) => n.y));
				const maxX = Math.max(...data.nodes.map((n) => n.x + n.width));
				const maxY = Math.max(...data.nodes.map((n) => n.y + n.height));
				// Below what is already in the middle of the view, not on top of it.
				const box = { x: c.x - (maxX - minX) / 2, y: c.y - (maxY - minY) / 2, width: maxX - minX, height: maxY - minY };
				const taken = [...canvas.nodes.values()].filter((n) => !isOffBoard(n));
				const down = slideFree([box], taken, 80)[0]!.y - box.y;
				for (const n of data.nodes) {
					n.x = Math.round(n.x + c.x - (minX + maxX) / 2);
					n.y = Math.round(n.y + c.y + down - (minY + maxY) / 2);
				}
				if (!mutate(ctx, canvas, () => canvas.importData(data, false))) return;
				const made = data.nodes.map((n) => canvas.nodes.get(n.id)).filter((n) => !!n);
				canvas.deselectAll();
				canvas.selectAll(new Set(made));
				canvas.zoomToSelection();
				ctx.events.emit("mermaid-inserted", canvas, made);
			} catch (error) {
				logError("[overpowered-canvas] mermaid: import", error);
				new Notice(t("mermaid.import.failed"));
			}
		};
		const ask = async (canvas: CanvasLike) => {
			// Start from a selected card that holds a chart, else from the clipboard when it does.
			const card = selectedNodes(canvas).map((n) => n.text ?? "").find((x) => parseMermaid(x));
			const clip = card ?? (await navigator.clipboard.readText().catch(() => ""));
			new ImportModal(ctx.app, t, clip && parseMermaid(clip) ? clip : "", (text) => void insert(canvas, text)).open();
		};

		canvasCommand(ctx, { id: "copy", name: t("mermaid.copy"), icon: "git-fork", can: (c) => c.nodes.size > 0 }, (c) => void copy(c));
		canvasCommand(ctx, { id: "import", name: t("mermaid.import"), icon: "git-fork", writable: true }, (c) => void ask(c));
		ctx.onSelectionMenu((menu, canvas) => menu.addItem((i) => i.setSection("action").setTitle(t("mermaid.copy")).setIcon("git-fork").onClick(() => void copy(canvas))));
	},
});
